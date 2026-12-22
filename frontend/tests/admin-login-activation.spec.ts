import { expect, test } from "@playwright/test";

test("authorized management never loads the login screen; an anonymous return does", async ({
  page,
  baseURL,
}) => {
  const origin = new URL(baseURL!).origin;
  const signInRequests: string[] = [];
  page.on("request", (request) => {
    const { pathname } = new URL(request.url());
    if (
      /\/(?:assets\/LoginPage-[^/]+\.js|src\/features\/account\/LoginPage\.tsx)$/.test(
        pathname,
      )
    )
      signInRequests.push(pathname);
  });
  await page.route(
    (url) => url.origin !== origin,
    (route) => route.abort(),
  );
  await page.route(
    (url) => url.origin === origin && url.pathname.startsWith("/api/"),
    (route) => {
      const request = route.request();
      const { pathname } = new URL(request.url());
      if (pathname === "/api/auth/login" && request.method() === "POST") {
        const { username } = request.postDataJSON();
        return route.fulfill({
          json:
            username === "synthetic-manager"
              ? { token: "synthetic-management-scope", user: { id: 71 } }
              : { token: "synthetic-member-scope", user: { id: 72 } },
        });
      }
      if (pathname === "/api/auth/me") {
        const bearer = request.headers().authorization;
        if (bearer === "Bearer synthetic-member-scope")
          return route.fulfill({
            json: {
              id: 72,
              username: "synthetic-member",
              role: "Member",
              accessLevel: 0,
              rosterVerified: false,
            },
          });
        if (bearer === "Bearer synthetic-management-scope")
          return route.fulfill({
            json: {
              id: 71,
              username: "synthetic-manager",
              role: "DraftWriter",
              accessLevel: 2,
              rosterVerified: true,
            },
          });
        return route.fulfill({
          status: 401,
          json: { error: "synthetic anonymous" },
        });
      }
      return route.fulfill({ json: [] });
    },
  );
  await page.addInitScript(() => {
    if (sessionStorage.getItem("scope-already-seeded")) return;
    sessionStorage.setItem("scope-already-seeded", "1");
    localStorage.setItem("admin_token", "synthetic-management-scope");
    localStorage.setItem("site_token", "synthetic-site-scope");
  });
  await page.goto("/admin");
  await expect(
    page.getByRole("navigation", { name: "管理栏目" }),
  ).toBeVisible();
  expect(signInRequests).toEqual([]);

  await page.evaluate(() => localStorage.removeItem("admin_token"));
  await page.reload();
  await expect(page.getByText("登录管理工作台，继续班史编纂。")).toBeVisible();
  await expect(
    page.getByRole("button", { name: "登录", exact: true }),
  ).toBeEnabled();
  await expect(page.getByRole("navigation", { name: "管理栏目" })).toHaveCount(
    0,
  );
  expect(signInRequests).toHaveLength(1);

  const username = page.getByRole("textbox", { name: "用户名" });
  const password = page.getByLabel("密码", { exact: true });
  const submit = page.getByRole("button", { name: "登录", exact: true });
  await username.fill("synthetic-member");
  await password.fill("synthetic-password");
  await submit.click();
  await expect(
    page.getByText("管理系统仅限编纂委员访问，普通账户请从站点入口登录。"),
  ).toBeVisible();
  await expect(page.getByRole("navigation", { name: "管理栏目" })).toHaveCount(
    0,
  );
  expect(
    await page.evaluate(() => localStorage.getItem("admin_token")),
  ).toBeNull();

  await username.fill("synthetic-manager");
  await password.fill("synthetic-password");
  await submit.click();
  await expect(
    page.getByRole("navigation", { name: "管理栏目" }),
  ).toBeVisible();
  await expect(page).toHaveURL(origin + "/admin");
  expect(await page.evaluate(() => localStorage.getItem("site_token"))).toBe(
    "synthetic-site-scope",
  );
});
