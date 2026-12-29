import { expect, test, type Page, type Route } from "@playwright/test";
import { selectSharedOption } from "./helpers/select";

const identity = {
  id: 1,
  username: "合成委员",
  role: "ExecutiveDeputyChair",
  accessLevel: 5,
  rosterVerified: false,
};
const user = {
  id: 2,
  username: "合成待建账号",
  role: "Reviewer",
  revision: 1,
  access_level: 0,
};
function gate() {
  let release!: () => void;
  let started!: () => void;
  return {
    waiting: new Promise<void>((done) => {
      release = done;
    }),
    entered: new Promise<void>((done) => {
      started = done;
    }),
    start: () => started(),
    release: () => release(),
  };
}
async function withSyntheticSession(
  page: Page,
  handle: (route: Route, pathname: string) => Promise<void> | undefined,
) {
  await page.addInitScript(() =>
    localStorage.setItem("admin_token", "synthetic-async-quality"),
  );
  await page.route(
    (url) => url.pathname.startsWith("/api/"),
    async (route) => {
      const pathname = new URL(route.request().url()).pathname;
      if (pathname === "/api/auth/me") return route.fulfill({ json: identity });
      return handle(route, pathname) ?? route.fulfill({ json: [] });
    },
  );
}

async function attemptLeaveWhilePending(page: Page, tab: string) {
  await page.getByRole("link", { name: "相关人物" }).click();
  // A route that is protected for the entire operation must not navigate
  // during this bounded observation, even if the user accepts any discard
  // confirmation. The operation is held by the test's explicit gate.
  await expect(
    page.waitForURL(/tab=characters$/, { timeout: 1000 }),
  ).rejects.toThrow(/Timeout/);
  await expect(page).toHaveURL(new RegExp("tab=" + tab + "$"));
}

for (const phase of ["registration", "verification"] as const) {
  test(`创建委员账号的 ${phase} 期间不得丢失导航保护或重复提交`, async ({
    page,
  }) => {
    const operation = gate();
    let writes = 0;
    const prompts: string[] = [];
    page.on("dialog", (dialog) => {
      prompts.push(dialog.message());
      void dialog.accept();
    });
    await withSyntheticSession(page, (route, pathname) => {
      if (pathname === "/api/users") {
        if (writes && phase === "verification")
          return (async () => {
            operation.start();
            await operation.waiting;
            await route.fulfill({ json: [user] });
          })();
        return route.fulfill({ json: writes ? [user] : [] });
      }
      if (
        pathname === "/api/auth/register" &&
        route.request().method() === "POST"
      ) {
        writes++;
        return (async () => {
          if (phase === "registration") {
            operation.start();
            await operation.waiting;
          }
          await route.fulfill({ json: user });
        })();
      }
    });
    try {
      await page.goto("/admin?tab=users");
      await page.getByRole("button", { name: "创建委员账号" }).click();
      await page.getByLabel("用户名", { exact: true }).fill(user.username);
      await page.getByLabel("初始密码").fill("synthetic-password");
      await selectSharedOption(
        page.getByRole("combobox", { name: "角色", exact: true }),
        user.role,
      );
      const submit = page.getByRole("button", {
        name: "创建账号",
        exact: true,
      });
      await submit.click();
      await operation.entered;
      await expect(submit).toBeDisabled();
      await expect(page.getByLabel("初始密码")).toHaveValue("");
      await attemptLeaveWhilePending(page, "users");
      expect(prompts).toHaveLength(0);
      expect(writes).toBe(1);
    } finally {
      operation.release();
    }
    await expect(page.getByText("账号已创建。", { exact: true })).toBeVisible();
    await expect(
      page.getByRole("row").filter({ hasText: user.username }),
    ).toBeVisible();
    await page.getByRole("link", { name: "相关人物" }).click();
    await expect(page).toHaveURL(/tab=characters$/);
    expect(prompts).toHaveLength(0);
    expect(writes).toBe(1);
  });
}

test("名册导入提交期间冻结输入并禁止退出，读取失败后锁定后续写入", async ({
  page,
}) => {
  const operation = gate();
  let writes = 0;
  let failRead = false;
  page.on("dialog", (dialog) => void dialog.accept());
  await withSyntheticSession(page, (route, pathname) => {
    if (pathname === "/api/roster/meta") {
      if (failRead)
        return route.fulfill({ status: 503, json: { error: "合成读取失败" } });
      return route.fulfill({ json: { revision: writes ? 2 : 1, count: 0 } });
    }
    if (pathname === "/api/roster") {
      if (route.request().method() === "POST") {
        writes++;
        return (async () => {
          operation.start();
          await operation.waiting;
          failRead = true;
          await route.fulfill({
            json: { issuedCount: 1, skippedCount: 0, revision: 2 },
          });
        })();
      }
      return route.fulfill({ json: [] });
    }
  });
  const entries = page.getByLabel(/名册 JSON/);
  const submit = page.getByRole("button", { name: "导入名册" });
  try {
    await page.goto("/admin?tab=roster");
    await entries.fill(
      JSON.stringify({
        entries: [{ examNo: "0424251560", legalName: "合成测试名字" }],
      }),
    );
    await submit.click();
    await operation.entered;
    await expect(entries).toBeDisabled();
    await expect(submit).toBeDisabled();
    await attemptLeaveWhilePending(page, "roster");
    expect(writes).toBe(1);
  } finally {
    operation.release();
  }
  await expect(page.getByText(/重新读取失败/)).toBeVisible({ timeout: 6000 });
  await expect(submit).toBeDisabled();
  await expect(entries).toHaveValue(
    JSON.stringify({
      entries: [{ examNo: "0424251560", legalName: "合成测试名字" }],
    }),
  );
  failRead = false;
  await page.getByRole("button", { name: "重新读取名册" }).click();
  await expect(submit).toBeEnabled();
  expect(writes).toBe(1);
});

const record = {
  id: 81,
  title: "仅合成的访问等级史事",
  grade: "八上",
  type: "zhengshi",
  status: "approved",
  access_level: 0,
  revision: 1,
};

test("访问等级写后等待读回时浏览器后退不得退出未确认操作", async ({ page }) => {
  const verification = gate();
  let writes = 0;
  await withSyntheticSession(page, (route, pathname) => {
    const request = route.request();
    if (pathname === "/api/records" && request.method() === "GET") {
      if (new URL(request.url()).searchParams.has("status"))
        return route.fulfill({ json: [] });
      if (writes)
        return (async () => {
          verification.start();
          await verification.waiting;
          await route.fulfill({
            json: [{ ...record, revision: 2, access_level: 2 }],
          });
        })();
      return route.fulfill({ json: [record] });
    }
    if (pathname === "/api/records/81" && request.method() === "PUT") {
      writes++;
      return route.fulfill({ json: { revision: 2 } });
    }
  });
  try {
    await page.goto("/admin?tab=characters");
    await page.getByRole("link", { name: "访问等级" }).click();
    await page.getByRole("tab", { name: "史事访问等级" }).click();
    await page
      .getByRole("row")
      .filter({ hasText: record.title })
      .getByRole("button", { name: "调整" })
      .click();
    const dialog = page.getByRole("dialog", { name: "调整史事访问等级" });
    await selectSharedOption(
      dialog.getByRole("combobox", { name: "目标访问等级" }),
      "2",
    );
    await dialog.getByRole("button", { name: "确认调整" }).click();
    await verification.entered;
    await page.goBack();
    await expect(page).toHaveURL(/tab=access$/);
    await expect(
      dialog.getByRole("button", { name: "正在提交" }),
    ).toBeDisabled();
    expect(writes).toBe(1);
  } finally {
    verification.release();
  }
  await expect(
    page.getByText("已重新读取并核对数据。", { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("row").filter({ hasText: record.title }),
  ).toContainText("Lv.2");
  await expect(
    page.getByRole("dialog", { name: "调整史事访问等级" }),
  ).toHaveCount(0);
  expect(writes).toBe(1);
});

for (const status of [403, 503] as const) {
  test(`访问等级读取返回 ${status} 时不得操作旧选择，恢复读取后重新选择`, async ({
    page,
  }) => {
    let fail = false;
    let writes = 0;
    let restored = false;
    await withSyntheticSession(page, (route, pathname) => {
      const request = route.request();
      if (pathname === "/api/records" && request.method() === "GET") {
        if (new URL(request.url()).searchParams.has("status"))
          return route.fulfill({ json: [] });
        if (fail)
          return route.fulfill({ status, json: { error: "合成读取失败" } });
        return route.fulfill({
          json: restored
            ? [{ ...record, id: 82, title: "合成重新授权史事" }]
            : [record],
        });
      }
      if (request.method() === "PUT") writes++;
    });
    await page.goto("/admin?tab=access");
    await page.getByRole("tab", { name: "史事访问等级" }).click();
    await page.getByRole("checkbox", { name: "选择史事 #81" }).check();
    await selectSharedOption(
      page.getByRole("combobox", { name: "批量目标访问等级" }),
      "2",
    );
    const apply = page.getByRole("button", { name: "应用调整" });
    await expect(apply).toBeEnabled();
    fail = true;
    await page.getByRole("button", { name: "重新读取", exact: true }).click();
    await expect(
      page.getByText("重新读取失败，请稍后重试。", { exact: true }),
    ).toBeVisible({ timeout: 6000 });
    await expect(page.getByText(record.title, { exact: true })).toHaveCount(0);
    if (status === 403) {
      await expect(apply).toHaveCount(0);
      await expect(
        page.getByText("已选择 1 篇史事", { exact: true }),
      ).toHaveCount(0);
    } else {
      await expect(apply).toBeDisabled();
    }
    expect(writes).toBe(0);
    fail = false;
    restored = true;
    await page.getByRole("button", { name: "重新读取", exact: true }).click();
    await expect(
      page.getByText("合成重新授权史事", { exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole("checkbox", { name: "选择史事 #82" }),
    ).not.toBeChecked();
    await expect(apply).toHaveCount(0);
    expect(writes).toBe(0);
  });
}

test("访问等级权限拒绝后不再展示先前失败结果中的受限史事标题", async ({
  page,
}) => {
  let denied = false;
  let writes = 0;
  await withSyntheticSession(page, (route, pathname) => {
    const request = route.request();
    if (pathname === "/api/records" && request.method() === "GET") {
      if (new URL(request.url()).searchParams.has("status"))
        return route.fulfill({ json: [] });
      return denied
        ? route.fulfill({ status: 403, json: { error: "合成拒绝" } })
        : route.fulfill({ json: [record] });
    }
    if (pathname === "/api/records/81" && request.method() === "PUT") {
      writes++;
      return route.fulfill({
        status: 409,
        json: { error: "合成冲突", currentRevision: 2 },
      });
    }
  });
  await page.goto("/admin?tab=access");
  await page.getByRole("tab", { name: "史事访问等级" }).click();
  await page
    .getByRole("row")
    .filter({ hasText: record.title })
    .getByRole("button", { name: "调整" })
    .click();
  const dialog = page.getByRole("dialog", { name: "调整史事访问等级" });
  await selectSharedOption(
    dialog.getByRole("combobox", { name: "目标访问等级" }),
    "2",
  );
  await dialog.getByRole("button", { name: "确认调整" }).click();
  const result = dialog.locator(".access-workspace__result");
  await expect(result).toContainText(record.title);
  await expect(result).toContainText("失败 1 条");
  denied = true;
  await dialog.getByRole("button", { name: "重新读取", exact: true }).click();
  await expect(
    page.getByText("当前权限已变化，无法继续核对。", { exact: true }),
  ).toBeVisible();
  await expect(dialog).toHaveCount(0);
  await expect(result).toHaveCount(0);
  await expect(page.getByText(record.title, { exact: true })).toHaveCount(0);
  expect(writes).toBe(1);
});
