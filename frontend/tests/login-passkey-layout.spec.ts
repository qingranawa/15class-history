import { expect, test } from "@playwright/test";
import { readFileSync } from "node:fs";
import { IsolatedD1 } from "../../tests/helpers/d1-adapter.mjs";

const origin = "https://history.qingran.vip";
test.use({ trace: "off", screenshot: "off" });
for (const backend of ["Worker", "Pages"] as const) {
  test(`${backend} native virtual passkey login retains the editorial brand`, async ({
    page,
    context,
    browserName,
    baseURL,
  }, info) => {
    test.skip(
      browserName !== "chromium",
      "CDP virtual authenticators are Chromium only",
    );
    test.setTimeout(60000);
    const local = new URL(baseURL!);
    expect(["127.0.0.1", "localhost"].includes(local.hostname)).toBe(true);
    const DB = new IsolatedD1();
    const env = {
      DB,
      JWT_SECRET: "synthetic-local-only",
      AUTH_UNIFIED_ENABLED: "false",
      AUTH_PASSKEY_ENABLED: "false",
      AUTH_TOTP_ENABLED: "false",
      AUTH_FACTORS_KEY: "ab".repeat(32),
      CORS_ORIGIN: origin,
    };
    const cookies = new Map<string, string>();
    try {
      DB.database.exec(
        readFileSync(
          new URL("../../worker/schema.sql", import.meta.url),
          "utf8",
        ),
      );
      const { hashPassword } = await import("../../worker/src/utils.js");
      const { default: worker } = await import("../../worker/src/index.js");
      const { onRequest: pages } =
        await import("../../functions/api/[[path]].js");
      const username = "synthetic_native",
        password = "synthetic-only-native-password";
      DB.database
        .prepare(
          "INSERT INTO users(id,username,password_hash,role) VALUES(1,?,?,'user')",
        )
        .run(username, await hashPassword(password));
      const set = DB.database.prepare(
        "UPDATE system_config SET config_value=? WHERE config_key=?",
      );
      set.run("synthetic approved test", "auth_voluntary_passkeys_decision");
      set.run("1", "auth_voluntary_passkeys_started");
      set.run("open", "auth_voluntary_passkeys_enrollment");
      async function dispatch(
        path: string,
        method: string,
        body: string | null = null,
      ) {
        const headers = new Headers({
          Origin: origin,
          "Content-Type": "application/json",
        });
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
        const response =
          backend === "Worker"
            ? await worker.fetch(request, env, { waitUntil() {} })
            : await pages({
                request,
                env,
                params: {
                  path: new URL(request.url).pathname.slice(5).split("/"),
                },
                waitUntil() {},
              });
        for (const token of response.headers.getSetCookie()) {
          const raw = token.split(";")[0],
            i = raw.indexOf("="),
            key = raw.slice(0, i),
            value = raw.slice(i + 1);
          if (value) cookies.set(key, value);
          else cookies.delete(key);
        }
        return response;
      }
      const post = (path: string, body: unknown) =>
        dispatch(path, "POST", JSON.stringify(body));
      let observeManual: () => void = () => {},
        releaseManual: () => void = () => {};
      const manualStarted = new Promise<void>((resolve) => {
        observeManual = resolve;
      });
      const continueManual = new Promise<void>((resolve) => {
        releaseManual = resolve;
      });
      // Every browser request is either fulfilled with the isolated backend or a
      // local dev/static asset. No request is ever sent to the actual RP host.
      await context.routeWebSocket("**/*", (socket) => socket.close());
      await context.route("**/*", async (route) => {
        const request = route.request(),
          url = new URL(request.url());
        if (url.origin !== origin) return route.abort();
        if (url.pathname === "/__synthetic_native")
          return route.fulfill({
            contentType: "text/html",
            body: "<!doctype html><title>Isolated virtual authenticator</title>",
          });
        if (url.pathname.startsWith("/api/")) {
          const out = await dispatch(
            url.pathname + url.search,
            request.method(),
            request.postData(),
          );
          if (
            url.pathname === "/api/auth/passkeys/login/options" &&
            request.postDataJSON()?.username === username
          ) {
            observeManual();
            await continueManual;
          }
          return route.fulfill({
            status: out.status,
            contentType: out.headers.get("content-type") ?? "application/json",
            body: await out.text(),
          });
        }
        const asset = new URL(url.pathname + url.search, local);
        return route.fulfill({
          response: await route.fetch({ url: asset.href, maxRedirects: 0 }),
        });
      });
      await page.goto(origin + "/__synthetic_native");
      const cdp = await context.newCDPSession(page);
      await cdp.send("WebAuthn.enable");
      const { authenticatorId } = await cdp.send(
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
      const login = await post("/api/auth/login", { username, password });
      expect(login.status).toBe(200);
      const tx = await (
        await post("/api/auth/reauth/start", { purpose: "credential_change" })
      ).json();
      const verified = await post("/api/auth/reauth/verify", {
        transactionId: tx.transactionId,
        method: "password",
        proof: password,
      });
      expect(verified.status).toBe(200);
      const optionsResponse = await post(
        "/api/auth/passkeys/register/options",
        { name: "Synthetic virtual device" },
      );
      expect(optionsResponse.status).toBe(200);
      const options = await optionsResponse.json();
      const proof = await page.evaluate(
        async (value) =>
          (await navigator.credentials.create({
            publicKey: PublicKeyCredential.parseCreationOptionsFromJSON(value),
          }))!.toJSON(),
        options.options,
      );
      const enrolled = await post("/api/auth/passkeys/register/verify", {
        transactionId: options.transactionId,
        response: proof,
      });
      expect(enrolled.status).toBe(201);
      cookies.clear();
      await cdp.send("WebAuthn.setAutomaticPresenceSimulation", {
        authenticatorId,
        enabled: false,
      });
      await page.emulateMedia({
        colorScheme: backend === "Worker" ? "dark" : "light",
      });
      await page.setViewportSize({ width: 1440, height: 900 });
      await page.goto(origin + "/login?redirect=/account");
      const brand = page.locator(".editorial-auth__brand");
      await expect(
        page.getByRole("button", { name: "使用通行密钥登录" }),
      ).toBeVisible();
      await page.evaluate(() => document.fonts.ready);
      const initial = await brand.boundingBox(),
        sameNode = await brand.elementHandle();
      await page.screenshot({
        path: info.outputPath("passkey-desktop.png"),
        fullPage: true,
        animations: "disabled",
      });
      await page.getByLabel("用户名", { exact: true }).fill(username);
      await page.getByRole("button", { name: "使用通行密钥登录" }).click();
      await manualStarted;
      expect(await brand.boundingBox()).toEqual(initial);
      expect(
        await sameNode!.evaluate(
          (el) =>
            el.isConnected &&
            el === document.querySelector(".editorial-auth__brand"),
        ),
      ).toBe(true);
      await cdp.send("WebAuthn.setAutomaticPresenceSimulation", {
        authenticatorId,
        enabled: true,
      });
      releaseManual();
      await page.waitForURL((url) => url.pathname === "/account");
      await expect(page.locator("#account-title")).toBeVisible();
      expect(cookies.has("__Host-history-session")).toBe(true);
      expect((await dispatch("/api/auth/me", "GET")).status).toBe(200);
    } finally {
      await context.close();
      DB.close();
    }
  });
}
