import { expect, test, type Page } from "@playwright/test";

const baseURL = process.env.REACT_TEST_DEV_SERVER === "1" ? "http://127.0.0.1:4174" : "http://127.0.0.1:4173";
const siteToken = "synthetic-account-suite-site";
const adminToken = "synthetic-account-suite-admin";

async function seed(page: Page, signedIn = false) {
  await page.addInitScript(({ site, admin }) => {
    if (site) localStorage.setItem("site_token", site);
    localStorage.setItem("admin_token", admin);
  }, { site: signedIn ? siteToken : "", admin: adminToken });
}

test("legacy login registration uses only public username/password and clears password", async ({ page }) => {
  await seed(page, true);
  const calls: unknown[] = [];
  await page.route("**/api/**", async (route) => {
    const request = route.request();
    switch (new URL(request.url()).pathname) {
      case "/api/auth/me":
        return route.fulfill({ status: 200, json: {
          id: 71, username: "synthetic_existing", role: "Chairperson", accessLevel: 5, rosterVerified: true,
        } });
      case "/api/auth/register":
        calls.push({ method: request.method(), authorization: request.headers().authorization ?? null, body: request.postDataJSON() });
        return route.fulfill({ status: 201, json: {
          id: 72, username: "synthetic_new", role: "user", message: "注册成功，等待管理员分配权限",
        } });
      default: return route.abort();
    }
  });
  await page.goto(baseURL + "/history/login.html");
  await page.getByRole("tab", { name: "注册", exact: true }).click();
  await page.getByLabel("用户名", { exact: true }).fill("synthetic_new");
  await page.getByLabel("密码", { exact: true }).fill("Synthetic-pass-01");
  await page.getByRole("button", { name: "注册账户" }).click();
  await expect(page.getByText("注册成功，请登录。")).toBeVisible();
  await expect(page.getByRole("tab", { name: "登录", exact: true })).toHaveAttribute("aria-selected", "true");
  await expect(page.getByLabel("用户名", { exact: true })).toHaveValue("synthetic_new");
  await expect(page.getByLabel("密码", { exact: true })).toHaveValue("");
  expect(calls).toEqual([{ method: "POST", authorization: null,
    body: { username: "synthetic_new", password: "Synthetic-pass-01" } }]);
  expect(await page.evaluate(() => ({ site: localStorage.getItem("site_token"), admin: localStorage.getItem("admin_token") })))
    .toEqual({ site: siteToken, admin: adminToken });
});

test("class activation posts exactly the roster contract and does not sign in automatically", async ({ page }) => {
  await seed(page);
  const synthetic = {
    examNo: "0424251560", legalName: "合成验收人物", activationCredential: "synthetic-activation-only-never-use",
    username: "synthetic_roster", password: "Synthetic-class-pass",
  };
  const calls: unknown[] = [];
  await page.route("**/api/**", async (route) => {
    const request = route.request();
    if (new URL(request.url()).pathname !== "/api/auth/activate") return route.abort();
    calls.push({ method: request.method(), authorization: request.headers().authorization ?? null, body: request.postDataJSON() });
    return route.fulfill({ status: 201, json: {
      message: "身份激活成功", user: { id: 73, username: synthetic.username, accessLevel: 1 },
    } });
  });
  await page.goto(baseURL + "/history/login.html");
  await page.getByRole("tab", { name: "班级身份激活" }).click();
  if (process.env.REACT_TEST_DEV_SERVER !== "1") {
    const assets = await page.evaluate(() =>
      performance.getEntriesByType("resource").map((entry) => new URL(entry.name).pathname),
    );
    expect(assets.some((asset) => /^\/assets\/(?:account-registration|client|session-manager|QueryClientProvider)-/.test(asset))).toBe(false);
  }
  await page.getByLabel("考号", { exact: true }).fill(synthetic.examNo);
  await page.getByLabel("名册登记姓名").fill(synthetic.legalName);
  await page.getByLabel("一次性激活凭据").fill(synthetic.activationCredential);
  await page.getByLabel("账户名（英文或拼音）").fill(synthetic.username);
  await page.getByLabel("账户密码（至少 8 位）").fill(synthetic.password);
  await page.getByRole("button", { name: "验证并激活班级身份" }).click();
  await expect(page.getByText("身份激活成功，请登录。")).toBeVisible();
  await expect(page.getByLabel("用户名", { exact: true })).toHaveValue(synthetic.username);
  await expect(page.getByLabel("密码", { exact: true })).toHaveValue("");
  expect(calls).toEqual([{ method: "POST", authorization: null, body: synthetic }]);
  const storage = await page.evaluate(() => ({
    site: localStorage.getItem("site_token"), admin: localStorage.getItem("admin_token"),
    values: Object.values(localStorage).join(" "),
  }));
  expect(storage.site).toBeNull();
  expect(storage.admin).toBe(adminToken);
  for (const value of Object.values(synthetic)) expect(storage.values).not.toContain(value);
});

test("password change uses the site credential; wrong current password keeps a valid session", async ({ page }) => {
  await seed(page, true);
  let checks = 0;
  const calls: unknown[] = [];
  await page.route("**/api/**", async (route) => {
    const request = route.request();
    const authorization = request.headers().authorization ?? null;
    switch (new URL(request.url()).pathname) {
      case "/api/auth/me":
        if (authorization !== "Bearer " + siteToken) return route.fulfill({ status: 401, json: { error: "未登录" } });
        checks++;
        return route.fulfill({ json: { id: 71, username: "synthetic_existing", role: "user", accessLevel: 1, rosterVerified: true } });
      case "/api/materials":
        return route.fulfill({ json: [] });
      case "/api/auth/password":
        calls.push({ method: request.method(), authorization, body: request.postDataJSON() });
        if (calls.length === 1) return route.fulfill({ status: 401, json: { error: "当前密码错误" } });
        return route.fulfill({ json: { message: "密码修改成功" } });
      default: return route.abort();
    }
  });
  await page.goto(baseURL + "/history/account.html");
  const passwordForm = page.getByRole("region", { name: "修改密码" });
  await expect(page.getByRole("link", { name: "编辑本人列传" })).toHaveAttribute("href", "/history/editorial.html?tab=biography&own=1");
  async function attempt(currentPassword: string) {
    await passwordForm.getByLabel("当前密码", { exact: true }).fill(currentPassword);
    await passwordForm.getByLabel("新密码", { exact: true }).fill("Synthetic-password-new");
    await passwordForm.getByLabel("确认新密码", { exact: true }).fill("Synthetic-password-new");
    await passwordForm.getByRole("button", { name: "保存新密码" }).click();
  }
  await attempt("Synthetic-wrong-current");
  await expect(passwordForm.getByRole("alert")).toContainText("当前密码错误");
  expect(checks).toBeGreaterThanOrEqual(2);
  await attempt("Synthetic-correct-current");
  await expect(passwordForm.getByRole("status")).toHaveText("密码已更新。");
  await expect(passwordForm.getByLabel("当前密码", { exact: true })).toHaveValue("");
  await expect(passwordForm.getByLabel("新密码", { exact: true })).toHaveValue("");
  expect(calls).toEqual(["Synthetic-wrong-current", "Synthetic-correct-current"].map((currentPassword) => ({
    method: "PUT", authorization: "Bearer " + siteToken,
    body: { currentPassword, newPassword: "Synthetic-password-new" },
  })));
  expect(await page.evaluate(() => ({ site: localStorage.getItem("site_token"), admin: localStorage.getItem("admin_token") })))
    .toEqual({ site: siteToken, admin: adminToken });
});

for (const loginPath of ["/login.html", "/history/login.html"]) {
  test(`login at ${loginPath} does not preload other legacy pages and keeps its return URL`, async ({ page }) => {
    test.skip(process.env.REACT_TEST_DEV_SERVER === "1", "Requires the packaged browser entry");
    await seed(page, true);
    const scripts = new Set<string>();
    page.on("request", (request) => {
      const url = new URL(request.url());
      if (url.origin === baseURL && url.pathname.endsWith(".js")) scripts.add(url.pathname);
    });
    await page.route("**/api/**", (route) => {
      const request = route.request();
      if (request.method() !== "GET" || new URL(request.url()).pathname !== "/api/auth/me" ||
          request.headers().authorization !== "Bearer " + siteToken) return route.abort();
      return route.fulfill({ json: {
        id: 71, username: "synthetic_existing", role: "user", accessLevel: 1, rosterVerified: true,
      } });
    });
    const returnPath = "/history/index.html?view=waishi";
    await page.goto(baseURL + loginPath + "?redirect=" + encodeURIComponent(returnPath));
    await expect(page.getByRole("heading", { name: "账户登录" })).toBeVisible();
    await expect(page.getByRole("link", { name: "继续访问" })).toHaveAttribute("href", returnPath);
    expect([...scripts].some((path) => /^\/assets\/LoginPage-/.test(path))).toBe(true);
    expect([...scripts].some((path) => /^\/assets\/LegacyEntryPage-/.test(path))).toBe(false);
  });
}
