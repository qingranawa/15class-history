import { expect, test } from "@playwright/test";

const baseURL =
  process.env.REACT_TEST_BASE_URL ??
  (process.env.REACT_TEST_DEV_SERVER === "1"
    ? "http://127.0.0.1:4174"
    : "http://127.0.0.1:4173");

test("only an anonymously verified reader persists comments, never a private alternate", async ({ page }) => {
  let privateAlternate = false;
  let anonymousProofUnavailable = false;
  await page.addInitScript(() => {
    localStorage.setItem("site_token", "synthetic-session");
    localStorage.setItem("hs_comments_v2:31:1", JSON.stringify([{ id: "synthetic", author: "合成", text: "未确认旧内容", time: "" }]));
    // Record only operations, never the existence or contents of legacy notes.
    const operations: string[] = [];
    const temporaryWrites: string[] = [];
    Object.defineProperty(window, "__temporaryCommentWrites", { value: temporaryWrites });
    const checkTemporary = (value: unknown, operation: string) => {
      if (typeof value === "string" && value.includes("受限临时合成评注")) temporaryWrites.push(operation);
    };
    Object.defineProperty(window, "__legacyCommentOperations", { value: operations });
    const reject = (operation: string): never => {
      operations.push(operation);
      throw new Error("Legacy comment storage must not be inspected");
    };
    const check = (key: unknown, operation: string) => {
      if (typeof key === "string" && /^hs_comments_\d+$/.test(key)) reject(operation);
    };
    const guarded = new Proxy(localStorage, {
      get(storage, key) {
        check(key, "property read");
        if (key === "length") reject("length");
        const value = Reflect.get(storage, key, storage);
        if (typeof value !== "function") return value;
        if (key === "key" || key === "clear") return () => reject(String(key));
        if (key === "getItem" || key === "setItem" || key === "removeItem") {
          return (...args: unknown[]) => {
            check(args[0], key);
            if (key === "setItem") checkTemporary(args[1], key);
            return Reflect.apply(value, storage, args);
          };
        }
        return value.bind(storage);
      },
      has(storage, key) { check(key, "probe"); return Reflect.has(storage, key); },
      set(storage, key, value) {
        check(key, "property write");
        checkTemporary(value, "property write");
        return Reflect.set(storage, key, value);
      },
      defineProperty(storage, key, descriptor) {
        check(key, "defineProperty");
        checkTemporary(descriptor.value, "defineProperty");
        return Reflect.defineProperty(storage, key, descriptor);
      },
      deleteProperty(storage, key) { check(key, "property delete"); return Reflect.deleteProperty(storage, key); },
      getOwnPropertyDescriptor(storage, key) { check(key, "descriptor probe"); return Reflect.getOwnPropertyDescriptor(storage, key); },
      ownKeys() { return reject("enumeration"); },
    });
    Object.defineProperty(window, "localStorage", { configurable: true, value: guarded });
  });
  await page.route((url) => url.origin !== baseURL, (route) => route.abort());
  await page.route((url) => url.origin === baseURL && url.pathname.startsWith("/api/"), async (route) => {
    const signedIn = !!route.request().headers().authorization;
    const path = new URL(route.request().url()).pathname;
    const item = { id: 1, grade: "八上", type: "zhengshi", date: "2026-01-05",
      title: "合成史事", status: "approved", access_level: 0 };
    const version = { id: 11, name: "原文", record_id: 1, is_default: 1,
      access_level: 0, status: "published", body: "合成公开正文" };
    const respond = (json: unknown, status = 200) => route.fulfill({ json, status });
    switch (path) {
      case "/api/auth/me": return respond({ id: 31, username: "合成账户", role: "user", accessLevel: 2, rosterVerified: false });
      case "/api/records": return respond([item]);
      case "/api/records/1": return respond(item);
      case "/api/records/1/versions":
        if (anonymousProofUnavailable && !signedIn) return respond({ error: "synthetic proof unavailable" }, 503);
        return respond(privateAlternate && signedIn ? [version, {
          ...version, id: 12, name: "受限版", access_level: 2, is_default: 0, body: "受限合成正文",
        }] : [version]);
      case "/api/config/public": return respond({ defaultGrade: "八上" });
      default: return respond([]);
    }
  });
  const visit = () => page.goto(baseURL + "/?view=zhengshi&readingRecord=1");
  const comments = page.getByRole("region", { name: "雁过留声" });
  const upgrade = comments.getByText(/旧版本机评注未迁入新版/);
  async function noLegacyOperations() {
    expect(await page.evaluate(() =>
      (window as Window & { __legacyCommentOperations: string[] }).__legacyCommentOperations)).toEqual([]);
  }
  async function leave(text: string) {
    await comments.getByLabel("评注内容").fill(text);
    await comments.getByRole("button", { name: "留下评注" }).click();
    await expect(comments.getByText(text, { exact: true })).toBeVisible();
  }

  await visit();
  await expect(comments.getByText(/公开史事的评注/)).toBeVisible();
  await expect(upgrade).toBeVisible();
  await expect(comments.getByText("未确认旧内容")).toHaveCount(0);
  expect(await page.evaluate(() => localStorage.getItem("hs_comments_v2:31:1"))).toContain("未确认旧内容");
  await leave("公开合成评注");
  await noLegacyOperations();

  anonymousProofUnavailable = true;
  await visit();
  await expect(comments.getByText(/仅提供临时评注/)).toBeVisible();
  await expect(upgrade).toHaveCount(0);
  await expect(comments.getByText("公开合成评注")).toHaveCount(0);
  await noLegacyOperations();

  anonymousProofUnavailable = false;
  privateAlternate = true;
  await visit();
  await expect(comments.getByText(/仅提供临时评注/)).toBeVisible();
  await expect(comments.getByText("公开合成评注")).toHaveCount(0);
  await expect(upgrade).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => localStorage.getItem("hs_comments_v2:31:1"))).toBeNull();
  await leave("受限临时合成评注");
  expect(await page.evaluate(() =>
    (window as Window & { __temporaryCommentWrites: string[] }).__temporaryCommentWrites)).toEqual([]);
  await noLegacyOperations();
  await visit();
  await expect(comments.getByText(/仅提供临时评注/)).toBeVisible();
  await expect(comments.getByText("受限临时合成评注")).toHaveCount(0);
  await expect(upgrade).toHaveCount(0);
  await noLegacyOperations();

  privateAlternate = false;
  await visit();
  await expect(comments.getByText("公开合成评注")).toBeVisible();
  await expect(upgrade).toBeVisible();
  await noLegacyOperations();
});
