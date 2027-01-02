import test from "node:test";
import assert from "node:assert/strict";
import {
  readFileSync,
  statSync,
  mkdtempSync,
  rmSync,
  mkdirSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { createServer } from "node:https";
import { execFileSync } from "node:child_process";
import { resolve, extname, sep } from "node:path";
import { randomBytes } from "node:crypto";
import { generate } from "otplib";
import {
  chromium,
  webkit,
} from "../frontend/node_modules/playwright/index.mjs";
import { IsolatedD1 } from "./helpers/d1-adapter.mjs";

// The browser uses the canonical RP as a synthetic origin but no network
// request is allowed to reach it: every browser route is intercepted before
// navigation and dispatched only to the local built frontend or actual
// in-process Worker/Pages handlers with an isolated memory D1.
const origin = "https://history.qingran.vip";
const artifact = resolve(import.meta.dirname, "../frontend/dist");
const css = new Map([
  [".js", "application/javascript"],
  [".mjs", "application/javascript"],
  [".css", "text/css"],
  [".json", "application/json"],
  [".html", "text/html"],
  [".svg", "image/svg+xml"],
  [".woff2", "font/woff2"],
  [".png", "image/png"],
  [".jpg", "image/jpeg"],
  [".webp", "image/webp"],
  [".ico", "image/x-icon"],
]);
const password = "synthetic-local-ui-acceptance";

async function fixture(kind, browserType, use = {}, transport = "canonical") {
  const DB = new IsolatedD1();
  DB.database.exec(
    readFileSync(new URL("../worker/schema.sql", import.meta.url), "utf8"),
  );
  const worker = kind === "worker";
  const { hashPassword } = await import(
    worker ? "../worker/src/utils.js" : "../functions/_lib/utils.js"
  );
  const hash = await hashPassword(password);
  DB.database
    .prepare(
      "INSERT INTO users(id,username,role,password_hash) VALUES(1,'synthetic-local-ux','user',?)",
    )
    .run(hash);
  const set = DB.database.prepare(
    "UPDATE system_config SET config_value=? WHERE config_key=?",
  );
  for (const stage of ["passkeys", "totp"]) {
    set.run("synthetic-only", `auth_voluntary_${stage}_decision`);
    set.run("1", `auth_voluntary_${stage}_started`);
    set.run("open", `auth_voluntary_${stage}_enrollment`);
  }
  const env = {
    DB,
    JWT_SECRET: randomBytes(32).toString("hex"),
    AUTH_FACTORS_KEY: randomBytes(32).toString("hex"),
    AUTH_UNIFIED_ENABLED: "false",
    AUTH_PASSKEY_ENABLED: "false",
    AUTH_TOTP_ENABLED: "false",
  };
  const pending = [];
  const ctx = {
    waitUntil(promise) {
      pending.push(promise);
    },
  };
  const routeApi = worker
    ? (await import("../worker/src/index.js")).default.fetch
    : (await import("../functions/api/[[path]].js")).onRequest;
  const logs = [],
    blocked = [],
    browser = await browserType.launch({ headless: true });
  let server,
    tlsDir,
    base = origin,
    intercept = null;
  async function actual(incoming) {
    const url = new URL(incoming.url);
    if (url.pathname.startsWith("/api/")) {
      const response = worker
        ? await routeApi(incoming, env, ctx)
        : await routeApi({
            request: incoming,
            env,
            params: { path: url.pathname.slice(5).split("/") },
            ...ctx,
          });
      logs.push({
        method: incoming.method,
        path: url.pathname,
        status: response.status,
      });
      return response;
    }
    let file = resolve(artifact, "." + decodeURIComponent(url.pathname));
    if (!file.startsWith(artifact + sep) && file !== artifact)
      return new Response(null, { status: 404 });
    try {
      if (!statSync(file).isFile()) throw Error();
    } catch {
      if (extname(url.pathname))
        return new Response("Not found", { status: 404 });
      file = resolve(artifact, "index.html");
    }
    return new Response(readFileSync(file), {
      status: 200,
      headers: {
        "content-type": css.get(extname(file)) || "application/octet-stream",
      },
    });
  }
  if (transport === "loopback") {
    // Test-only ephemeral certificate. The browser verifies real network cookies
    // and the server's URL/Origin checks without rewriting the incoming origin.
    tlsDir = mkdtempSync(resolve(tmpdir(), "history-auth-ux-tls-"));
    const key = resolve(tlsDir, "key.pem"),
      cert = resolve(tlsDir, "cert.pem");
    execFileSync(
      "openssl",
      [
        "req",
        "-x509",
        "-newkey",
        "rsa:2048",
        "-sha256",
        "-nodes",
        "-days",
        "1",
        "-subj",
        "/CN=127.0.0.1",
        "-keyout",
        key,
        "-out",
        cert,
      ],
      { stdio: "ignore" },
    );
    server = createServer(
      { key: readFileSync(key), cert: readFileSync(cert) },
      async (req, res) => {
        try {
          const chunks = [];
          for await (const chunk of req) chunks.push(chunk);
          const body = Buffer.concat(chunks);
          const headers = new Headers();
          for (let i = 0; i < req.rawHeaders.length; i += 2)
            headers.append(req.rawHeaders[i], req.rawHeaders[i + 1]);
          const response = await actual(
            new Request(base + req.url, {
              method: req.method,
              headers,
              ...(body.length ? { body } : {}),
            }),
          );
          res.statusCode = response.status;
          for (const [k, v] of response.headers)
            if (k !== "set-cookie") res.setHeader(k, v);
          if (response.headers.getSetCookie().length)
            res.setHeader("set-cookie", response.headers.getSetCookie());
          res.end(Buffer.from(await response.arrayBuffer()));
        } catch {
          res.statusCode = 500;
          res.end("isolated test transport error");
        }
      },
    );
    await new Promise((resolve, reject) => {
      server.on("error", reject);
      server.listen(0, "127.0.0.1", resolve);
    });
    base = `https://127.0.0.1:${server.address().port}`;
  }
  const context = await browser.newContext({
    serviceWorkers: "block",
    viewport: { width: 390, height: 844 },
    ...(transport === "loopback" ? { ignoreHTTPSErrors: true } : {}),
    ...use,
  });
  await context.route("**/*", async (route) => {
    const request = route.request(),
      url = new URL(request.url());
    if (url.origin !== base) {
      blocked.push(url.origin);
      return route.abort();
    }
    if (intercept && (await intercept(request, route, url))) return;
    if (transport === "loopback") return route.continue();
    const incoming = new Request(url.href, {
      method: request.method(),
      headers: await request.allHeaders(),
      ...(request.postDataBuffer() ? { body: request.postDataBuffer() } : {}),
    });
    const response = await actual(incoming);
    const headers = Object.fromEntries(response.headers);
    if (response.headers.getSetCookie().length)
      headers["set-cookie"] = response.headers.getSetCookie().join("\n");
    return route.fulfill({
      status: response.status,
      headers,
      body: Buffer.from(await response.arrayBuffer()),
    });
  });
  const page = await context.newPage();
  page.setDefaultTimeout(12000);
  const pageErrors = [];
  page.on("pageerror", (error) => pageErrors.push(error.name));
  async function login() {
    await page.goto(
      base + "/login?redirect=" + encodeURIComponent("/account?tab=security"),
    );
    await page.getByLabel("用户名", { exact: true }).fill("synthetic-local-ux");
    await page.getByLabel("密码", { exact: true }).fill(password);
    await Promise.all([
      page.waitForResponse(
        (r) => r.url().endsWith("/api/auth/login") && r.ok(),
      ),
      page.waitForResponse(
        (r) => r.url().endsWith("/api/auth/me") && r.status() === 200,
      ),
      page.getByRole("button", { name: "登录账户", exact: true }).click(),
    ]);
    await page.waitForURL(
      (url) =>
        url.pathname === "/account" &&
        url.searchParams.get("tab") === "security",
    );
    await page
      .getByRole("heading", { name: "账户安全", exact: true })
      .waitFor();
  }
  return {
    page,
    context,
    browser,
    base,
    DB,
    logs,
    actual,
    blocked,
    pageErrors,
    login,
    setInterception(fn) {
      intercept = fn;
    },
    async close() {
      await context.close();
      await browser.close();
      if (server) await new Promise((r) => server.close(r));
      if (tlsDir) rmSync(tlsDir, { recursive: true, force: true });
      await Promise.allSettled(pending);
      DB.close();
    },
  };
}

// Evidence only at states that contain no credential/QR/recovery code. No
// traces, storage state, or screenshots of sensitive entry fields are saved.
async function screenshot(f, name) {
  const folder = process.env.AUTH_UX_SCREENSHOT_DIR;
  if (!folder) return;
  mkdirSync(folder, { recursive: true });
  // These selected steps deliberately contain no QR or recovery-code list.
  // Refuse a capture if a credential/one-time-code input is nonempty.
  const empty = await f.page
    .locator('input[type="password"],input[autocomplete="one-time-code"]')
    .evaluateAll((items) => items.every((el) => !el.value));
  assert(empty, "refused screenshot containing a filled credential input");
  if (
    !(await f.page
      .getByRole("dialog")
      .isVisible()
      .catch(() => false))
  )
    await f.page.evaluate(() => window.scrollTo(0, 0));
  await f.page.screenshot({
    path: resolve(folder, name + ".png"),
    fullPage: true,
    animations: "disabled",
  });
}
const wait = (locator) => locator.waitFor({ state: "visible" });
const button = (scope, name) =>
  scope.getByRole("button", { name, exact: true });
const dialog = (f) => f.page.getByRole("dialog").last();
const num = (f, table, where = "1=1") =>
  Number(
    f.DB.database
      .prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE ${where}`)
      .get().n,
  );
const hits = (f, path, method) =>
  f.logs.filter((x) => x.path === path && (!method || x.method === method));
async function detail(f, tab) {
  await f.page.goto(`${f.base}/account?tab=security&security=${tab}`);
}
async function geometry(page, width, height, colorScheme) {
  await page.setViewportSize({ width, height });
  await page.emulateMedia({ colorScheme });
  const x = await page.evaluate(() => ({
    width: document.documentElement.scrollWidth,
    viewport: document.documentElement.clientWidth,
  }));
  assert(
    x.width <= x.viewport + 1,
    `horizontal overflow at ${width}×${height} ${colorScheme}`,
  );
}
async function virtual(f) {
  const cdp = await f.context.newCDPSession(f.page);
  await cdp.send("WebAuthn.enable");
  const add = () =>
    cdp.send("WebAuthn.addVirtualAuthenticator", {
      options: {
        protocol: "ctap2",
        transport: "internal",
        hasResidentKey: true,
        hasUserVerification: true,
        isUserVerified: true,
        automaticPresenceSimulation: true,
      },
    });
  return { cdp, add };
}
async function confirmPassword(f) {
  const d = dialog(f);
  // Account-only confirmation automatically obtains a server challenge.
  // The user still explicitly chooses/proves a method; no operation auto-authorizes.
  await wait(button(d, "继续验证"));
  const switchMethod = button(d, "账户密码（改用密码）");
  const input = d.getByLabel("当前密码", { exact: true });
  await wait(input.or(switchMethod).first());
  if (await switchMethod.isVisible()) await switchMethod.click();
  await input.fill(password);
  await button(d, "继续验证").click();
}
async function saveKeyName(f, name) {
  const d = dialog(f);
  await wait(d.getByText("通行密钥已添加，可选命名", { exact: true }));
  await d.getByLabel("名称", { exact: true }).fill(name);
  await button(d, "保存名称").click();
  await d.waitFor({ state: "hidden" });
}
// Real virtual WebAuthn through full React application and actual Worker/Pages
// handlers; credential material is generated only by the virtual authenticator.
for (const kind of ["worker", "pages"])
  test(`${kind} full UI automatically resumes passkey and never requires a name first`, async (t) => {
    t.mock.timers.enable({ apis: ["Date"], now: new Date() });
    const f = await fixture(kind, chromium);
    try {
      await f.login();
      if (kind === "worker") {
        await geometry(f.page, 390, 844, "dark");
        await screenshot(f, "worker-overview-dark-mobile");
      } else {
        await geometry(f.page, 1440, 900, "light");
        await screenshot(f, "pages-overview-light-desktop");
        await geometry(f.page, 390, 844, "light");
      }
      await detail(f, "passkeys");
      const v = await virtual(f);
      const first = await v.add();
      await button(f.page, "添加通行密钥").click();
      assert.equal(
        await dialog(f).getByLabel("名称", { exact: true }).count(),
        0,
      );
      await wait(dialog(f).getByLabel("当前密码", { exact: true }));
      assert.equal(
        hits(f, "/api/auth/reauth/start", "POST").at(-1)?.status,
        200,
      );
      assert.equal(hits(f, "/api/auth/reauth/verify", "POST").length, 0);
      await button(dialog(f), "取消身份确认").click();
      await dialog(f).waitFor({ state: "hidden" });
      assert.equal(num(f, "auth_voluntary_passkeys"), 0);
      assert.equal(hits(f, "/api/auth/passkeys/register/verify").length, 0);
      // Start the second attempt from the UI once and let successful identity
      // confirmation continue it. There must not be a second click of Add.
      await button(f.page, "添加通行密钥").click();
      await confirmPassword(f);
      await saveKeyName(f, "合成验收密钥一");
      assert.equal(num(f, "auth_voluntary_passkeys", "revoked_at IS NULL"), 1);
      assert.equal(hits(f, "/api/auth/passkeys/register/verify").length, 1);
      assert(
        f.logs.some(
          (x) => x.path === "/api/auth/reauth/verify" && x.status === 200,
        ),
      );
      assert.equal(
        f.DB.database
          .prepare(
            "SELECT name FROM auth_voluntary_passkeys WHERE user_id=1 AND revoked_at IS NULL",
          )
          .get().name,
        "合成验收密钥一",
      );
      await v.cdp.send("WebAuthn.removeVirtualAuthenticator", {
        authenticatorId: first.authenticatorId,
      });
      await v.add();
      // Expire the previous recent proof so the second enrollment exercises
      // the real server-provided method choice rather than a cached proof.
      t.mock.timers.tick(10 * 60_000);
      const starts = hits(f, "/api/auth/reauth/start", "POST").length;
      const verified = hits(f, "/api/auth/reauth/verify", "POST").length;
      const nativeOptions = hits(
        f,
        "/api/auth/passkeys/reauth/options",
        "POST",
      ).length;
      await button(f.page, "添加通行密钥").click();
      await wait(button(dialog(f), "通行密钥（用通行密钥）"));
      await wait(button(dialog(f), "账户密码（改用密码）"));
      await wait(dialog(f).getByText("确认您的身份", { exact: true }));
      assert.equal(
        hits(f, "/api/auth/reauth/start", "POST").length - starts,
        1,
      );
      assert.equal(hits(f, "/api/auth/reauth/verify", "POST").length, verified);
      assert.equal(
        hits(f, "/api/auth/passkeys/reauth/options", "POST").length,
        nativeOptions,
      );
      await screenshot(f, `${kind}-actual-identity-method-choices`);
      await confirmPassword(f);
      await wait(
        dialog(f).getByText("通行密钥已添加，可选命名", { exact: true }),
      );
      await button(dialog(f), "暂不命名").click();
      await dialog(f).waitFor({ state: "hidden" });
      assert.equal(num(f, "auth_voluntary_passkeys", "revoked_at IS NULL"), 2);
      assert.equal(hits(f, "/api/auth/passkeys/register/verify").length, 2);
      await screenshot(f, `${kind}-passkeys-mobile-two-credentials`);
      for (const colorScheme of ["light", "dark"])
        for (const [w, h] of [
          [320, 640],
          [390, 844],
          [1440, 900],
        ])
          await geometry(f.page, w, h, colorScheme);
      await button(f.page, "撤销").first().click();
      const removal = f.page.waitForResponse(
        (r) =>
          r.request().method() === "DELETE" &&
          new URL(r.url()).pathname.startsWith("/api/auth/passkeys/"),
      );
      await button(dialog(f), "撤销通行密钥").click();
      if (!(await removal).ok()) {
        const replay = f.page.waitForResponse(
          (r) =>
            r.request().method() === "DELETE" &&
            new URL(r.url()).pathname.startsWith("/api/auth/passkeys/") &&
            r.ok(),
        );
        await confirmPassword(f);
        await replay;
      }
      assert.equal(num(f, "auth_voluntary_passkeys", "revoked_at IS NULL"), 1);
      assert.deepEqual(f.pageErrors, []);
    } finally {
      await f.close();
    }
  });

// Real WebKit network service supports the canonical product's cookie policy
// without giving the browser a fictitious passkey-compatible origin.
for (const [kind, engine, transport] of [
  ["worker", chromium, "canonical"],
  ["pages", webkit, "loopback"],
])
  test(`${kind} full UI continuous TOTP setup, real recovery codes and second-stage sign-in`, async (t) => {
    t.mock.timers.enable({ apis: ["Date"], now: new Date() });
    const f = await fixture(kind, engine, { colorScheme: "dark" }, transport);
    try {
      await f.login();
      await detail(f, "totp");
      await button(f.page, "设置").click();
      await button(dialog(f), "开始设置").click();
      const [setupResponse] = await Promise.all([
        f.page.waitForResponse(
          (r) => r.url().endsWith("/api/auth/mfa/totp/setup") && r.ok(),
          { timeout: 25000 },
        ),
        confirmPassword(f),
      ]);
      const setup = await setupResponse.json();
      assert(typeof setup.manualKey === "string" && setup.manualKey.length > 0);
      await wait(
        dialog(f).getByText("步骤 2 / 3：绑定验证器", { exact: true }),
      );
      await dialog(f)
        .getByLabel("动态验证码", { exact: true })
        .fill(await generate({ secret: setup.manualKey }));
      const enable = f.page.waitForResponse(
        (r) =>
          r.url().endsWith("/api/auth/mfa/totp/enable") && r.status() === 200,
      );
      await button(dialog(f), "验证并启用").click();
      const enabled = await (await enable).json();
      assert.equal(enabled.recoveryCodes.length, 10);
      assert.equal(new Set(enabled.recoveryCodes).size, 10);
      await wait(
        dialog(f).getByText("步骤 3 / 3：保存恢复代码", { exact: true }),
      );
      assert.equal(num(f, "auth_voluntary_totp", "revoked_at IS NULL"), 1);
      assert.equal(
        num(f, "auth_voluntary_recovery_codes", "consumed_at IS NULL"),
        10,
      );
      await wait(button(dialog(f), "复制恢复代码"));
      await wait(button(dialog(f), "下载恢复代码"));
      const logoutResponse = f.page.waitForResponse(
        (r) =>
          r.url().endsWith("/api/auth/sessions/logout") ||
          r.url().endsWith("/api/auth/revoke-session"),
        { timeout: 15000 },
      );
      await button(dialog(f), "已保存").click();
      await dialog(f).waitFor({ state: "hidden" });
      await logoutResponse;
      await wait(f.page.getByRole("link", { name: "登录账户", exact: true }));
      t.mock.timers.tick(31_000);
      await f.page.goto(
        f.base +
          "/login?redirect=" +
          encodeURIComponent("/account?tab=security"),
      );
      await f.page
        .getByLabel("用户名", { exact: true })
        .fill("synthetic-local-ux");
      await f.page.getByLabel("密码", { exact: true }).fill(password);
      const pending = f.page.waitForResponse(
        (r) => r.url().endsWith("/api/auth/login") && r.ok(),
      );
      await button(f.page, "登录账户").click();
      assert.equal((await (await pending).json()).status, "requires_factor");
      // pending authentication must not issue a full business session. Ask the
      // actual isolated handler via browser fetch, not a fixture response.
      assert.equal(
        await f.page.evaluate(
          async () =>
            (await fetch("/api/auth/me", { credentials: "include" })).status,
        ),
        401,
      );
      await wait(
        f.page.getByRole("heading", { name: "两步验证", exact: true }),
      );
      await wait(f.page.getByText("账户密码已验证", { exact: true }));
      await screenshot(f, `${kind}-pending-totp-mobile`);
      assert.equal(
        await f.page
          .getByText("当前尚未登录", { exact: false })
          .filter({ visible: true })
          .count(),
        0,
      );
      for (const colorScheme of ["light", "dark"])
        for (const [w, h] of [
          [320, 640],
          [390, 844],
          [1440, 900],
        ])
          await geometry(f.page, w, h, colorScheme);
      const otp = f.page.getByLabel("动态验证码", { exact: true });
      await wait(otp);
      assert.equal(await otp.count(), 1, "one semantic OTP input");
      assert.equal(await otp.getAttribute("autocomplete"), "one-time-code");
      assert.equal(await otp.getAttribute("inputmode"), "numeric");
      // Six visual positions are a single semantic input, not six focus traps.
      const slots = f.page.locator(".auth-otp-slots span");
      assert.equal(await slots.count(), 6, "six OTP visual slots");
      for (const [w, h] of [
        [320, 640],
        [390, 844],
        [1440, 900],
      ]) {
        await geometry(f.page, w, h, "dark");
        const boxes = await slots.evaluateAll((es) =>
          es.map((e) => {
            const r = e.getBoundingClientRect();
            return { w: r.width, h: r.height, left: r.left, right: r.right };
          }),
        );
        assert(
          boxes.every(
            (r) =>
              r.w > 0 &&
              Math.abs(r.w - r.h) <= 1.5 &&
              r.left >= -1 &&
              r.right <= w + 1,
          ),
          `OTP boxes must remain square and visible at ${w}`,
        );
      }
      await geometry(f.page, 390, 844, "dark");
      await otp.focus();
      await otp.pressSequentially("012");
      assert.equal(await otp.inputValue(), "012");
      assert.equal((await slots.allTextContents()).slice(0, 3).join(""), "012");
      await otp.press("End");
      await otp.press("Backspace");
      assert.equal(await otp.inputValue(), "01");
      assert.equal((await slots.allTextContents()).slice(0, 2).join(""), "01");
      await otp.fill("");
      // Browser inserts a complete string via the same real input event path
      // as native paste. No OS clipboard is accessed or altered.
      await otp.focus();
      await f.page.keyboard.insertText("012345");
      assert.equal(
        await otp.inputValue(),
        "012345",
        "complete six-digit input retains a leading zero",
      );
      await otp.fill("");
      await otp.fill("01234");
      const incomplete = hits(f, "/api/auth/mfa/totp/verify", "POST").length;
      const continueButton = button(f.page, "验证并登录");
      if (await continueButton.isEnabled()) await continueButton.click();
      assert.equal(
        hits(f, "/api/auth/mfa/totp/verify", "POST").length,
        incomplete,
        "incomplete OTP does not send verification",
      );
      await otp.fill("");
      const valid = await generate({ secret: setup.manualKey });
      await otp.fill(valid === "000000" ? "111111" : "000000");
      const rejected = f.page.waitForResponse(
        (r) =>
          r.url().endsWith("/api/auth/mfa/totp/verify") && r.status() >= 400,
      );
      await continueButton.click();
      await rejected;
      await wait(f.page.getByRole("alert"));
      assert.equal(
        await f.page.evaluate(
          async () =>
            (await fetch("/api/auth/me", { credentials: "include" })).status,
        ),
        401,
      );
      await otp.fill(valid);
      const verify = f.page.waitForResponse(
        (r) =>
          r.url().endsWith("/api/auth/mfa/totp/verify") && r.status() === 200,
      );
      await button(f.page, "验证并登录").click();
      assert.equal((await (await verify).json()).status, "authenticated");
      await f.page.waitForURL((url) => url.pathname === "/account");
      // Exercise a real one-time recovery code from a fresh password-first flow;
      // successful recovery may enter re-binding only, never business auth.
      await f.page.goto(f.base + "/account");
      f.page.once("dialog", (prompt) => void prompt.accept());
      const ended = f.page.waitForResponse(
        (r) =>
          r.url().endsWith("/api/auth/sessions/logout") ||
          r.url().endsWith("/api/auth/revoke-session"),
        { timeout: 15000 },
      );
      await button(f.page, "退出登录").click();
      await ended;
      await wait(f.page.getByRole("link", { name: "登录账户", exact: true }));
      await f.page.goto(f.base + "/login");
      await f.page
        .getByLabel("用户名", { exact: true })
        .fill("synthetic-local-ux");
      await f.page.getByLabel("密码", { exact: true }).fill(password);
      const pendingRecovery = f.page.waitForResponse(
        (r) => r.url().endsWith("/api/auth/login") && r.ok(),
      );
      await button(f.page, "登录账户").click();
      assert.equal(
        (await (await pendingRecovery).json()).status,
        "requires_factor",
      );
      await button(f.page, "无法获取验证码？使用恢复代码").click();
      await wait(
        f.page.getByRole("heading", { name: "使用恢复代码", exact: true }),
      );
      const recoveryInput = f.page.getByLabel("恢复代码", { exact: true });
      await recoveryInput.fill(enabled.recoveryCodes[0]);
      assert.equal(
        await recoveryInput.inputValue(),
        enabled.recoveryCodes[0],
        "recovery code retains original format",
      );
      assert.equal(
        await f.page.locator(".auth-otp-slots span").count(),
        0,
        "recovery uses ordinary text, not numeric OTP slots",
      );
      const recovery = f.page.waitForResponse(
        (r) => r.url().endsWith("/api/auth/mfa/recovery/verify") && r.ok(),
      );
      await button(f.page, "验证并继续").click();
      await recovery;
      await wait(
        f.page.getByRole("heading", {
          name: "重新绑定动态验证码",
          exact: true,
        }),
      );
      assert.equal(
        await f.page.evaluate(
          async () =>
            (await fetch("/api/auth/me", { credentials: "include" })).status,
        ),
        401,
      );
      assert.equal(
        num(f, "auth_voluntary_recovery_codes", "consumed_at IS NOT NULL"),
        1,
      );
      const reboundSetup = f.page.waitForResponse(
        (r) => r.url().endsWith("/api/auth/mfa/totp/setup") && r.ok(),
      );
      await button(f.page, "开始重新绑定").click();
      const replacement = await (await reboundSetup).json();
      assert(
        typeof replacement.manualKey === "string" &&
          replacement.manualKey.length > 0,
      );
      await f.page
        .getByLabel("动态验证码", { exact: true })
        .fill(await generate({ secret: replacement.manualKey }));
      const rebound = f.page.waitForResponse(
        (r) => r.url().endsWith("/api/auth/mfa/totp/enable") && r.ok(),
      );
      await button(f.page, "确认绑定").click();
      const recovered = await (await rebound).json();
      assert.equal(recovered.recoveryCodes.length, 10);
      assert.equal(
        num(f, "auth_voluntary_recovery_codes", "consumed_at IS NULL"),
        10,
      );
      await wait(button(f.page, "已保存，重新登录"));
      await button(f.page, "已保存，重新登录").click();
      assert.equal(
        await f.page.evaluate(
          async () =>
            (await fetch("/api/auth/me", { credentials: "include" })).status,
        ),
        401,
      );
      assert.deepEqual(f.pageErrors, []);
    } finally {
      await f.close();
    }
  });

test("worker failed or interrupted reauthentication cannot resume or duplicate a real mutation", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: new Date() });
  const f = await fixture("worker", chromium);
  try {
    await f.login();
    await detail(f, "passkeys");
    const v = await virtual(f);
    await v.add();
    async function begin() {
      await button(f.page, "添加通行密钥").click();
      await wait(dialog(f).getByLabel("当前密码", { exact: true }));
      assert.equal(
        hits(f, "/api/auth/reauth/start", "POST").at(-1)?.status,
        200,
      );
    }
    await begin();
    await dialog(f)
      .getByLabel("当前密码", { exact: true })
      .fill("synthetic-incorrect-password");
    const failed = f.page.waitForResponse(
      (r) => r.url().endsWith("/api/auth/reauth/verify") && r.status() >= 400,
    );
    await button(dialog(f), "继续验证").click();
    await failed;
    await wait(dialog(f).getByRole("alert"));
    assert.equal(num(f, "auth_voluntary_passkeys"), 0);
    assert.equal(hits(f, "/api/auth/passkeys/register/verify").length, 0);
    await button(dialog(f), "取消身份确认").click();
    await dialog(f).waitFor({ state: "hidden" });
    await begin();
    f.setInterception(async (request, route, url) => {
      if (
        request.method() === "POST" &&
        url.pathname === "/api/auth/reauth/verify"
      ) {
        await route.abort("failed");
        return true;
      }
      return false;
    });
    await dialog(f).getByLabel("当前密码", { exact: true }).fill(password);
    await button(dialog(f), "继续验证").click();
    await wait(dialog(f).getByRole("alert"));
    assert.equal(num(f, "auth_voluntary_passkeys"), 0);
    await button(dialog(f), "取消身份确认").click();
    await dialog(f).waitFor({ state: "hidden" });
    f.setInterception(null);
    await begin();
    t.mock.timers.tick(10 * 60_000);
    await dialog(f).getByLabel("当前密码", { exact: true }).fill(password);
    const expired = f.page.waitForResponse(
      (r) => r.url().endsWith("/api/auth/reauth/verify") && r.status() >= 400,
    );
    await button(dialog(f), "继续验证").click();
    await expired;
    await wait(dialog(f).getByRole("alert"));
    assert.equal(num(f, "auth_voluntary_passkeys"), 0);
    await button(dialog(f), "取消身份确认").click();
    await dialog(f).waitFor({ state: "hidden" });
    await begin();
    await dialog(f).getByLabel("当前密码", { exact: true }).fill(password);
    const before = hits(f, "/api/auth/reauth/verify").length;
    await button(dialog(f), "继续验证").evaluate((el) => {
      el.click();
      el.click();
    });
    await wait(
      dialog(f).getByText("通行密钥已添加，可选命名", { exact: true }),
    );
    await button(dialog(f), "暂不命名").click();
    await dialog(f).waitFor({ state: "hidden" });
    assert.equal(hits(f, "/api/auth/reauth/verify").length - before, 1);
    assert.equal(hits(f, "/api/auth/passkeys/register/verify").length, 1);
    assert.equal(num(f, "auth_voluntary_passkeys", "revoked_at IS NULL"), 1);
  } finally {
    await f.close();
  }
});

test("pages password change reauth continues to original form, validates old session invalidation", async () => {
  const f = await fixture("pages", webkit, {}, "loopback");
  const next = "synthetic-local-new-password";
  try {
    await f.login();
    await detail(f, "password");
    await button(f.page, "修改密码").click();
    await button(dialog(f), "确认身份后修改密码").click();
    await confirmPassword(f);
    const d = dialog(f);
    const oldCookie = (await f.context.cookies()).find(
      (c) => c.name === "__Host-history-session",
    );
    assert(oldCookie && oldCookie.value, "old isolated credential missing");
    await wait(d.getByLabel("新密码", { exact: true }));
    await d.getByLabel("当前密码", { exact: true }).fill(password);
    await d.getByLabel("新密码", { exact: true }).fill(next);
    await d.getByLabel("确认新密码", { exact: true }).fill(next);
    const changed = f.page.waitForResponse(
      (r) => r.url().endsWith("/api/auth/password") && r.ok(),
    );
    await button(d, "保存新密码").click();
    await changed;
    assert.equal(
      hits(f, "/api/auth/password").filter((x) => x.method !== "GET").length,
      1,
    );
    assert.equal(
      (
        await f.actual(
          new Request(f.base + "/api/auth/me", {
            headers: { Cookie: oldCookie.name + "=" + oldCookie.value },
          }),
        )
      ).status,
      401,
    );
    assert.equal(
      await f.page.evaluate(
        async () =>
          (await fetch("/api/auth/me", { credentials: "include" })).status,
      ),
      200,
    );
    await f.page.goto(f.base + "/login");
    await f.page
      .getByLabel("用户名", { exact: true })
      .fill("synthetic-local-ux");
    await f.page.getByLabel("密码", { exact: true }).fill(next);
    const relogin = f.page.waitForResponse(
      (r) => r.url().endsWith("/api/auth/login") && r.ok(),
    );
    await button(f.page, "登录账户").click();
    assert.equal((await (await relogin).json()).status, "authenticated");
  } finally {
    await f.close();
  }
});

test("worker session UI revocation invalidates the actual second synthetic session", async () => {
  const f = await fixture("worker", chromium);
  try {
    await f.login();
    const second = await f.actual(
      new Request(f.base + "/api/auth/login", {
        method: "POST",
        headers: {
          Origin: f.base,
          "Content-Type": "application/json",
          "User-Agent": "synthetic-secondary-browser",
        },
        body: JSON.stringify({ username: "synthetic-local-ux", password }),
      }),
    );
    assert.equal(second.status, 200);
    const cookie = second.headers
      .getSetCookie()
      .find((x) => x.startsWith("__Host-history-session="))
      ?.split(";")[0];
    assert(cookie && cookie.length > 0, "real isolated second cookie missing");
    assert.equal(
      (
        await f.actual(
          new Request(f.base + "/api/auth/me", { headers: { Cookie: cookie } }),
        )
      ).status,
      200,
    );
    await detail(f, "sessions");
    await button(f.page, "注销").click();
    const d = dialog(f);
    const response = f.page.waitForResponse(
      (r) =>
        r.request().method() === "DELETE" &&
        new URL(r.url()).pathname.startsWith("/api/auth/sessions/"),
    );
    await button(d, "注销此会话").click();
    if (!(await response).ok()) {
      const retry = f.page.waitForResponse(
        (r) =>
          r.request().method() === "DELETE" &&
          new URL(r.url()).pathname.startsWith("/api/auth/sessions/") &&
          r.ok(),
      );
      await confirmPassword(f);
      await retry;
    }
    await d.waitFor({ state: "hidden" });
    assert.equal(
      (
        await f.actual(
          new Request(f.base + "/api/auth/me", { headers: { Cookie: cookie } }),
        )
      ).status,
      401,
    );
    assert.equal(
      await f.page.evaluate(
        async () =>
          (await fetch("/api/auth/me", { credentials: "include" })).status,
      ),
      200,
    );
    assert.equal(num(f, "auth_sessions", "revoked_at IS NULL"), 1);
    await screenshot(f, "worker-sessions-after-revocation");
  } finally {
    await f.close();
  }
});
