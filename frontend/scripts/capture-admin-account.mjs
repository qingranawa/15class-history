import { chromium } from "@playwright/test";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";

// 使用隔离的合成响应，截图和性能报告不包含真实账户资料。
const after = process.env.UI_AFTER_URL ?? "http://127.0.0.1:4181";
const before = process.env.UI_BEFORE_URL ?? "http://127.0.0.1:4182";
const out = path.resolve(
  process.env.UI_OUTPUT_DIR ?? "../output/playwright/admin-account",
);
await mkdir(out, { recursive: true });
const identity = {
  id: 100,
  username: "示例编纂账户",
  role: "ExecutiveDeputyChair",
  accessLevel: 4,
  rosterVerified: true,
};
const people = [
  {
    id: 1,
    name: "示例人物甲",
    nicknames: ["班级委员"],
    gender: "男",
    first_age: 13,
    revision: 2,
    traits: "参与班级活动",
    description: "参与多项班级活动，相关事迹收录于正史。",
  },
  {
    id: 2,
    name: "示例人物乙",
    nicknames: ["史事记录者", "编纂委员"],
    gender: "",
    revision: 1,
    description: "负责班级史事的整理与编纂工作。".repeat(16),
  },
  {
    id: 3,
    name: "示例人物丙",
    nicknames: [],
    gender: "",
    revision: 0,
    description: "",
  },
];
const records = [
  {
    id: 1,
    title: "示例开篇记",
    status: "approved",
    grade: "七上",
    type: "zhengshi",
    access_level: 0,
    updated_at: "2026-09-01",
    revision: 1,
  },
  {
    id: 2,
    title: "示例活动记",
    status: "pending_review",
    grade: "八上",
    type: "zhengshi",
    access_level: 1,
    updated_at: "2026-09-02",
    revision: 1,
  },
  {
    id: 3,
    title: "示例草稿",
    status: "draft",
    grade: "八上",
    type: "waishi",
    access_level: 0,
    updated_at: "2026-09-03",
    revision: 1,
  },
];
const browser = await chromium.launch({ headless: true });
const measurements = [];
async function setup(
  origin,
  { width = 1440, height = 900, theme = "dark", authenticated = true } = {},
) {
  const context = await browser.newContext({
    viewport: { width, height },
    colorScheme: theme,
  });
  if (authenticated)
    await context.addInitScript(() => {
      localStorage.setItem("site_token", "synthetic-site");
      localStorage.setItem("admin_token", "synthetic-admin");
    });
  const seen = [];
  await context.route(
    (url) => url.pathname.startsWith("/api/"),
    async (route) => {
      const req = route.request();
      const url = new URL(req.url());
      seen.push({ path: url.pathname, method: req.method() });
      let json = [];
      if (url.pathname === "/api/auth/me") json = identity;
      else if (url.pathname === "/api/auth/roster/identity")
        json = {
          rosterIdentity: { legalName: "示例姓名", examNo: "0000000012" },
        };
      else if (url.pathname === "/api/auth/password")
        json = { message: "密码已更新" };
      else if (url.pathname === "/api/biographies/me") json = null;
      else if (url.pathname === "/api/roster/meta")
        json = { revision: 1, count: 0 };
      else if (url.pathname === "/api/characters") json = people;
      else if (url.pathname === "/api/records")
        json = records.filter(
          (r) =>
            !url.searchParams.get("status") ||
            r.status === url.searchParams.get("status"),
        );
      else if (url.pathname === "/api/materials")
        json = [
          {
            id: 1,
            status: "submitted",
            title: "示例素材",
            submitter_id: 100,
            material_type: "text",
            revision: 1,
          },
        ];
      else if (url.pathname === "/api/config")
        json = {
          users: 1,
          records: 3,
          materials: 1,
          roles: ["user", "ExecutiveDeputyChair"],
          defaultGrade: "八上",
          configRevision: 0,
        };
      else if (url.pathname === "/api/config/public")
        json = { defaultGrade: "八上" };
      else if (url.pathname === "/api/users")
        json = [
          {
            id: 100,
            username: "示例编纂账户",
            role: "ExecutiveDeputyChair",
            access_level: 4,
            revision: 2,
            roster_exam_no: "0000000012",
          },
          {
            id: 101,
            username: "示例账户",
            role: "user",
            access_level: 0,
            revision: 1,
          },
        ];
      else if (url.pathname === "/api/logs")
        json = [{ id: 1, action: "update_record", created_at: "2026-09-03" }];
      await route.fulfill({ json });
    },
  );
  const page = await context.newPage();
  page.setDefaultTimeout(12000);
  page.on("pageerror", (error) => console.error("浏览器错误", error.message));
  const mounts = [];
  const documents = [];
  page.on("request", (request) => {
    if (request.isNavigationRequest() && request.frame() === page.mainFrame())
      documents.push(request.url());
  });
  await page.exposeBinding("__reportMount", (_source, name) => {
    mounts.push(name);
  });
  await page.addInitScript(() => {
    const seenFibers = new WeakSet();
    window.__mountReports = [];
    window.__REACT_DEVTOOLS_GLOBAL_HOOK__ = {
      renderers: new Map(),
      supportsFiber: true,
      inject: (renderer) => {
        window.__REACT_DEVTOOLS_GLOBAL_HOOK__.renderers.set(1, renderer);
        return 1;
      },
      onCommitFiberRoot: (_id, root) => {
        function visit(fiber) {
          if (!fiber) return;
          const seen = seenFibers.has(fiber);
          seenFibers.add(fiber);
          const name = fiber.type?.name;
          if (
            !seen &&
            !fiber.alternate &&
            ["SessionProvider", "EditorProvider", "AdminWorkspace"].includes(
              name,
            )
          ) {
            window.__mountReports.push(window.__reportMount(name));
          }
          visit(fiber.child);
          visit(fiber.sibling);
        }
        visit(root.current);
      },
      onCommitFiberUnmount: () => {},
    };
  });
  return { context, page, seen, mounts, documents, origin };
}
async function shot(page, name) {
  await page.screenshot({
    path: path.join(out, name + ".png"),
    animations: "disabled",
  });
}
try {
  for (const [label, origin, admin] of [
    ["修改前", before, "/admin.html"],
    ["修改后", after, "/admin"],
  ]) {
    const { context, page, seen, mounts, documents } = await setup(origin);
    const entered = performance.now();
    await page.goto(origin + admin);
    await page.getByRole("heading", { name: "工作台", exact: true }).waitFor();
    await page.evaluate(() => Promise.all(window.__mountReports));
    const initial = {
      milliseconds: Math.round(performance.now() - entered),
      requests: seen.length,
      identityRequests: seen.filter((r) => r.path === "/api/auth/me").length,
      mounts: [...mounts],
    };
    await shot(page, label + "-后台工作台");
    const steps = [];
    const destinations = [
      ["全部史事", "全部史事"],
      ["素材", "素材"],
      ["草稿", "草稿与退回稿件"],
      ["待审核", "稿件审核"],
      ["相关人物", "相关人物"],
      ["委员会史", "委员会史"],
      ["列传管理", "列传管理"],
      ["大事年表", "大事年表"],
      ["专题史", "专题史"],
      ["纪念日", "纪念日"],
      ["班级名册", "名册与身份绑定"],
      ["职员管理", "用户管理"],
      ["访问等级", "访问等级"],
      ["系统设置", "系统配置"],
      ["工作台", "工作台"],
    ];
    for (const [link, heading] of destinations) {
      const start = performance.now();
      const index = seen.length;
      const mountIndex = mounts.length;
      const documentIndex = documents.length;
      await page
        .getByRole("link", { name: new RegExp(`^${link}(?:\\s*\\d+)?$`) })
        .first()
        .click();
      await page
        .getByRole("heading", { name: heading, exact: true })
        .first()
        .waitFor();
      await page.evaluate(() => Promise.all(window.__mountReports));
      steps.push({
        link,
        milliseconds: Math.round(performance.now() - start),
        requests: seen.length - index,
        identityRequests: seen
          .slice(index)
          .filter((r) => r.path === "/api/auth/me").length,
        documentNavigations: documents.length - documentIndex,
        mounts: mounts.slice(mountIndex),
      });
      if (link === "相关人物") await shot(page, label + "-人物管理");
      if (link === "系统设置" && label === "修改后") {
        await page.getByRole("combobox", { name: "首页默认学期" }).click();
        await shot(page, label + "-系统设置下拉");
        await page.keyboard.press("Escape");
      }
    }
    if (label === "修改后") {
      await page
        .getByRole("link", { name: "访问等级", exact: true })
        .first()
        .click();
      await page
        .getByRole("heading", { name: "访问等级", exact: true })
        .waitFor();
      await page.getByRole("combobox", { name: "调整到" }).first().click();
      await shot(page, label + "-访问等级下拉");
      await page.keyboard.press("Escape");
    }
    measurements.push({ version: label, initial, steps });
    await page.goto(origin + "/account");
    await page
      .getByRole("heading", { name: "账户设置" })
      .or(page.getByRole("heading", { name: "账户", exact: true }))
      .first()
      .waitFor();
    await shot(page, label + "-账户页面");
    if (label === "修改后") {
      await page.getByText("示例编纂账户", { exact: true }).first().count();
      await page.locator(".account-menu summary").click();
      await shot(page, label + "-桌面账户菜单");
      await page.keyboard.press("Escape");
      await page.getByRole("button", { name: "修改密码" }).click();
      await shot(page, label + "-修改密码");
    }
    await page.goto(origin + "/");
    await page.locator(".archive-hero h1").waitFor();
    await page
      .locator(".archive-hero h1")
      .screenshot({ path: path.join(out, label + "-首页数字.png") });
    await context.close();
  }
  for (const theme of ["light", "dark"]) {
    const desktop = await setup(after, { width: 1440, height: 900, theme });
    await desktop.page.goto(after + "/admin");
    await desktop.page
      .getByRole("heading", { name: "工作台", exact: true })
      .waitFor();
    await shot(desktop.page, "修改后-桌面工作台-" + theme);
    await desktop.page.goto(after + "/account");
    await desktop.page.getByRole("heading", { name: "账户设置" }).waitFor();
    await shot(desktop.page, "修改后-桌面账户页面-" + theme);
    await desktop.context.close();
    const { context, page } = await setup(after, {
      width: 390,
      height: 844,
      theme,
    });
    await page.goto(after + "/account");
    await page.getByRole("heading", { name: "账户设置" }).waitFor();
    await page.locator(".account-menu summary").click();
    await shot(page, "修改后-移动账户菜单-" + theme);
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "修改密码" }).click();
    await shot(page, "修改后-移动密码对话框-" + theme);
    await context.close();
    const baseline = await setup(before, { width: 390, height: 844, theme });
    await baseline.page.goto(before + "/account");
    await baseline.page
      .getByRole("heading", { name: "账户", exact: true })
      .or(baseline.page.getByRole("heading", { name: "账户设置" }))
      .first()
      .waitFor();
    await shot(baseline.page, "修改前-移动账户页面-" + theme);
    await baseline.context.close();
  }
  for (const [label, origin, route] of [
    ["修改前", before, "/admin.html"],
    ["修改后", after, "/admin"],
    ["站点", after, "/login"],
  ]) {
    const { context, page } = await setup(origin, { authenticated: false });
    await page.goto(origin + route);
    await page
      .getByRole("heading", {
        name: label === "修改前" ? "15班史记管理系统" : "15班史记",
      })
      .waitFor();
    await shot(page, label + "-登录");
    await context.close();
  }
  await writeFile(
    path.join(out, "性能测量.json"),
    JSON.stringify(measurements, null, 2),
  );
  console.log(JSON.stringify(measurements, null, 2));
} finally {
  await browser.close();
}
