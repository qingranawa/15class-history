import { expect, test, type Page } from "@playwright/test";

const origin = process.env.REACT_TEST_BASE_URL ?? (process.env.REACT_TEST_DEV_SERVER === "1" ? "http://127.0.0.1:4174" : "http://127.0.0.1:4173");
const records = [
  { id: 181, type: "zhengshi", grade: "八上", title: "公开合成史事", date: "2026-11-02",
    status: "approved", access_level: 0, content: "甲乙复核", honorific: "合成史评", related_character_ids: "[21,22]" },
  { id: 182, type: "waishi", grade: "八上", title: "级别受限合成史事", date: "2026-12-01",
    status: "approved", access_level: 2, content: "受限合成语料", related_character_ids: "[21,22]" },
  { id: 183, type: "waishi", grade: "八上", title: "合成草稿", date: "2026-12-01",
    status: "draft", access_level: 0, content: "草稿合成语料", related_character_ids: "[21,22]" },
] as const;
const persons = [{ id: 21, name: "合成甲", nicknames: ["甲别名"] }, { id: 22, name: "合成乙", nicknames: [] }];
const fixtureToken = "pure-fixture-adminscope-no-real-token";

async function setup(page: Page, options: {
  failPublic?: () => boolean;
  revokePublic?: () => boolean;
  emptyGraph?: () => boolean;
  holdPublicRecords?: () => Promise<void> | undefined;
  holdDetail?: () => Promise<void> | undefined;
  holdPeople?: () => Promise<void> | undefined;
  holdSections?: () => Promise<void> | undefined;
  holdAuth?: () => Promise<void> | undefined;
  authenticated?: boolean;
  listRecords?: typeof records[number][];
} = {}) {
  const calls: Array<{ path: string; bearer: string }> = [];
  if (options.authenticated !== false)
    await page.addInitScript((value) => localStorage.setItem("site_token", value), fixtureToken);
  await page.route((url) => url.origin !== origin, (route) => route.abort());
  await page.route((url) => url.origin === origin && url.pathname.startsWith("/api/"), async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const bearer = request.headers().authorization ?? "";
    calls.push({ path: url.pathname, bearer });
    if (url.pathname === "/api/auth/me") {
      await options.holdAuth?.();
      return route.fulfill({ json: {
        id: 5001, username: "parity-fixture", role: "Reviewer", accessLevel: 2, rosterVerified: false,
      } });
    }
    if (url.pathname === "/api/config/public") return route.fulfill({ json: { defaultGrade: "八上" } });
    if (url.pathname === "/api/mcp/public/grants" && request.method() === "GET")
      return route.fulfill({ json: { enabled: true, grants: [] } });
    if (url.pathname === "/api/characters") {
      await options.holdPeople?.();
      return route.fulfill({ json: persons });
    }
    if (["/api/topics", "/api/biographies", "/api/committee-history", "/api/timeline"].includes(url.pathname)) {
      await options.holdSections?.();
      return route.fulfill({ json: [] });
    }
    if (url.pathname === "/api/records") {
      if (!bearer) await options.holdPublicRecords?.();
      const source = options.listRecords ?? records;
      if (!bearer && options.emptyGraph?.()) {
        return route.fulfill({ json: source.filter((item) => item.type === url.searchParams.get("type"))
          .map((item) => ({ ...item, access_level: 2 })) });
      }
      if (!bearer && options.failPublic?.() && url.searchParams.get("type") === "xishi") {
        return route.fulfill({ status: 503, json: { error: "synthetic unavailable" } });
      }
      // Consciously return leaked synthetic rows to exercise frontend fail-closed filters too.
      return route.fulfill({ json: source.filter((item) => item.type === url.searchParams.get("type")) });
    }
    const readerVersions = [
      {
        id: 1832,
        record_id: 181,
        status: "published",
        access_level: 2,
        name: "内部阅读版",
        is_default: 1,
        body: "合成受限正文",
      },
      {
        id: 1811,
        record_id: 181,
        status: "draft",
        access_level: 0,
        name: "合成草稿版本",
        is_default: 0,
        body: "合成草稿正文",
      },
      {
        id: 1812,
        record_id: 181,
        status: "published",
        access_level: 0,
        name: "原文",
        is_default: 0,
        body: "合成公开可阅读正文",
      },
    ];
    if (url.pathname === "/api/records/181") {
      await options.holdDetail?.();
      const record =
        !bearer && options.revokePublic?.()
          ? { ...records[0], access_level: 2 }
          : records[0];
      return route.fulfill({
        json:
          url.searchParams.get("view") === "reader"
            ? { record, versions: readerVersions }
            : record,
      });
    }
    if (url.pathname === "/api/records/181/versions")
      return route.fulfill({ json: readerVersions });
    return route.fulfill({ json: [] });
  });
  return calls;
}

test("慢速网络下史事列表骨架与最终列表保持同列结构及主题适配", async ({ page }) => {
  let release!: () => void;
  let hold = new Promise<void>((resolve) => { release = resolve; });
  const rows = Array.from({ length: 4 }, (_, index) => ({
    id: 210 + index,
    type: "zhengshi",
    grade: "八上",
    title: `慢速网络合成史事${index + 1}`,
    date: `2026-11-0${index + 1}`,
    status: "approved",
    access_level: 0,
    content: `这是第${index + 1}条合成公开史事正文。`,
    honorific: "合成史评。",
    related_character_ids: null,
  })) as typeof records[number][];
  await setup(page, {
    authenticated: false,
    holdPublicRecords: () => hold,
    listRecords: rows,
  });
  await page.addInitScript(() => {
    const shifts: number[] = [];
    Object.defineProperty(window, "__uiuxLayoutShifts", { value: shifts });
    if (PerformanceObserver.supportedEntryTypes.includes("layout-shift")) {
      new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) {
          const shift = entry as PerformanceEntry & { value: number; hadRecentInput: boolean };
          if (!shift.hadRecentInput) shifts.push(shift.value);
        }
      }).observe({ type: "layout-shift", buffered: true });
    }
  });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.emulateMedia({ colorScheme: "dark" });
  await page.goto(origin + "/?view=zhengshi");
  const skeleton = page.getByRole("status", { name: "正在加载史事" });
  await expect(skeleton.locator(".archive-listing-skeleton__card")).toHaveCount(4);
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await page.screenshot({ path: "test-results/uiux-skeleton-list-desktop-dark.png" });
  release();
  await expect(page.getByRole("link", { name: "慢速网络合成史事1：阅读全文" })).toBeVisible();
  await expect(page.locator(".archive-record")).toHaveCount(4);
  const cls = await page.evaluate(() =>
    ((window as Window & { __uiuxLayoutShifts?: number[] }).__uiuxLayoutShifts ?? [])
      .reduce((total, shift) => total + shift, 0),
  );
  expect(cls).toBeLessThan(0.2);

  hold = new Promise<void>((resolve) => { release = resolve; });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ colorScheme: "light" });
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  await expect(page.getByRole("status", { name: "正在加载史事" })).toBeVisible();
  await expect(page.locator(".archive-listing-skeleton__card")).toHaveCount(4);
  await page.screenshot({ path: "test-results/uiux-skeleton-list-mobile-light.png" });
  release();
  await expect(page.getByRole("link", { name: "慢速网络合成史事1：阅读全文" })).toBeVisible();
});

test("慢速网络下阅读骨架切换为单一原文且不显示单标签栏", async ({ page }) => {
  let release!: () => void;
  const hold = new Promise<void>((resolve) => { release = resolve; });
  await setup(page, { authenticated: false, holdDetail: () => hold });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.emulateMedia({ colorScheme: "dark" });
  await page.goto(origin + "/?view=zhengshi&readingRecord=181");
  const reader = page.getByRole("dialog", { name: "史事详情" });
  await expect(reader.locator(".archive-reader-skeleton")).toBeVisible();
  await page.screenshot({ path: "test-results/uiux-reader-skeleton-desktop-dark.png" });
  release();
  await expect(reader.getByRole("heading", { name: "公开合成史事" })).toBeVisible();
  await expect(reader.getByRole("tablist")).toHaveCount(0);
  await expect(reader.getByText("合成公开可阅读正文")).toBeVisible();
  await page.screenshot({ path: "test-results/uiux-reader-desktop-dark-after.png" });
});

test("多个有权访问的阅读版本仍可切换", async ({ page }) => {
  await setup(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(origin + "/?view=zhengshi&readingRecord=181");
  const reader = page.getByRole("dialog", { name: "史事详情" });
  await expect(reader.getByRole("tablist")).toBeVisible();
  await expect(reader.getByText("合成受限正文")).toBeVisible();
  await reader.getByRole("tab", { name: "原文" }).click();
  await expect(reader.getByText("合成公开可阅读正文")).toBeVisible();
});

test("搜索重置筛选保留关键词，搜索结果截图呈现高亮", async ({ page }) => {
  let release!: () => void;
  const hold = new Promise<void>((resolve) => { release = resolve; });
  await setup(page, { authenticated: false, holdPublicRecords: () => hold });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.emulateMedia({ colorScheme: "light" });
  await page.goto(origin + "/?view=zhengshi");
  await page.getByRole("button", { name: "检索全部史事" }).click();
  const search = page.getByRole("dialog", { name: "史海钩沉" });
  await expect(search.getByRole("status", { name: "正在加载搜索资料" })).toBeVisible();
  await page.screenshot({ path: "test-results/uiux-search-skeleton-desktop-light.png" });
  release();
  await expect(search.locator(".archive-search-skeleton")).toHaveCount(0);
  const input = search.getByRole("searchbox", { name: "搜索史事关键词" });
  await input.fill("甲乙复核");
  const hit = search.getByRole("link", { name: /公开合成史事/ });
  await expect(hit.locator("mark")).toHaveText("甲乙复核");
  await search.getByRole("radio", { name: "年级", exact: true }).click();
  await expect(search.getByRole("combobox", { name: "筛选学期" })).toBeVisible();
  await search.getByRole("button", { name: "重置筛选", exact: true }).click();
  await expect(input).toHaveValue("甲乙复核");
  await expect(search.getByRole("radio", { name: "全部", exact: true })).toHaveAttribute("aria-checked", "true");
  await expect(hit.locator("mark")).toHaveText("甲乙复核");
  await page.screenshot({ path: "test-results/uiux-search-desktop-light-after.png" });
});

test("人物、栏目与统计页在慢速网络中显示匹配骨架并切换到真实内容", async ({ page }) => {
  const deferred = () => {
    let release!: () => void;
    const promise = new Promise<void>((resolve) => { release = resolve; });
    return { promise, release };
  };
  let gate = deferred();
  await setup(page, {
    authenticated: false,
    holdPublicRecords: () => gate.promise,
    holdPeople: () => gate.promise,
    holdSections: () => gate.promise,
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ colorScheme: "dark" });

  await page.goto(origin + "/?view=characters&sort=alphabet");
  const people = page.getByRole("status", { name: "正在加载人物" });
  await expect(people.locator("article")).toHaveCount(6);
  await page.screenshot({ path: "test-results/uiux-skeleton-people-mobile-dark.png" });
  gate.release();
  await expect(page.getByText("合成甲", { exact: true }).first()).toBeVisible();

  gate = deferred();
  await page.goto(origin + "/?view=biographies");
  await expect(page.getByRole("status", { name: "正在加载栏目内容" })).toBeVisible();
  await page.screenshot({ path: "test-results/uiux-skeleton-biographies-mobile-dark.png" });
  gate.release();
  await expect(page.locator(".page-skeleton--chapters")).toHaveCount(0);

  gate = deferred();
  await page.goto(origin + "/?view=timeline");
  await expect(page.getByRole("status", { name: "正在加载栏目内容" })).toBeVisible();
  await page.screenshot({ path: "test-results/uiux-skeleton-timeline-mobile-dark.png" });
  gate.release();
  await expect(page.locator(".page-skeleton--chapters")).toHaveCount(0);

  gate = deferred();
  await page.goto(origin + "/?view=stats");
  await expect(page.getByRole("status", { name: "正在统计公开史事" })).toBeVisible();
  await page.screenshot({ path: "test-results/uiux-skeleton-stats-mobile-dark.png" });
  gate.release();
  await expect(page.locator(".page-skeleton--stats")).toHaveCount(0);
});

test("账户会话恢复时使用账户骨架，恢复后展示真实账户页面", async ({ page }) => {
  let release!: () => void;
  const hold = new Promise<void>((resolve) => { release = resolve; });
  await setup(page, { holdAuth: () => hold });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.emulateMedia({ colorScheme: "light" });
  await page.goto(origin + "/account.html");
  await expect(page.getByRole("status", { name: "正在加载账户资料" })).toBeVisible();
  await page.screenshot({ path: "test-results/uiux-skeleton-account-desktop-light.png" });
  release();
  await expect(
    page.getByRole("heading", { name: "个人事务中心" }),
  ).toBeVisible();
});

test("three public statistics views count only approved level-zero records, even when signed in", async ({ page }) => {
  const calls = await setup(page);
  await page.goto(origin + "/?view=stats");
  const summary = page.getByRole("region", { name: "统计文字摘要" });
  await expect(summary.getByText("合成甲：1 条")).toBeVisible();
  await expect(summary.getByText("合成乙：1 条")).toBeVisible();
  await page.getByRole("tab", { name: "字数分布" }).click();
  await expect(summary.getByText("八上：1 条，平均 4 字")).toBeVisible();
  await page.getByRole("tab", { name: "时间分布" }).click();
  await expect(summary.getByText("2026-11：1 条")).toBeVisible();
  await expect(summary.getByText(/2026-12/)).toHaveCount(0);
  expect(calls.filter((call) => call.path === "/api/records" || call.path === "/api/characters")
    .every((call) => call.bearer === "")).toBe(true);
});

test("a failed public category keeps all statistics hidden until successful retry", async ({ page }) => {
  let failing = true;
  await setup(page, { failPublic: () => failing });
  await page.goto(origin + "/?view=stats");
  await expect(page.getByRole("alert")).toContainText("统计加载失败");
  await expect(page.getByRole("region", { name: "统计文字摘要" })).toHaveCount(0);
  failing = false;
  await page.getByRole("button", { name: "重试" }).click();
  await expect(page.getByRole("region", { name: "统计文字摘要" })).toBeVisible();
});

test("relation diagram exposes only public co-occurrence, exports PNG and opens person detail", async ({ page }) => {
  await setup(page);
  await page.goto(origin + "/?view=characters&sort=alphabet");
  await page.getByRole("button", { name: "关系图谱", exact: true }).click();
  const graph = page.getByRole("dialog", { name: "人物关系图谱" });
  await graph.getByRole("button", { name: "合成甲（1）" }).click();
  await expect(graph.getByText("合成乙 · 共同出场 1 次")).toBeVisible();
  const download = page.waitForEvent("download");
  await graph.getByRole("button", { name: "下载 PNG" }).click();
  expect((await download).suggestedFilename()).toMatch(/\.png$/);
  await graph.getByRole("button", { name: "查看人物详情" }).click();
  await expect(page.getByRole("dialog", { name: "人物详情" }).getByRole("heading", { name: "合成甲" })).toBeVisible();
  await page.goBack();
  await expect(page.getByRole("dialog", { name: "人物详情" })).toHaveCount(0);
});

test("the graph does not join separate records with a repeated ID or override manual assignments", async ({
  page,
}) => {
  const rows = [
    {
      ...records[0],
      title: "合成乙仅出现在标题",
      related_character_ids: "[21]",
    },
    {
      ...records[0],
      type: "waishi",
      title: "合成甲仅出现在另一卷标题",
      related_character_ids: [22],
    },
    {
      ...records[0],
      id: 191,
      title: "合成甲、合成乙仅出现在标题",
      related_character_ids: [],
    },
  ] as unknown as (typeof records)[number][];
  await setup(page, { authenticated: false, listRecords: rows });
  await page.goto(origin + "/?view=characters&sort=alphabet");
  await page.getByRole("button", { name: "关系图谱", exact: true }).click();
  const graph = page.getByRole("dialog", { name: "人物关系图谱" });
  await expect(
    graph.getByText("2 位人物，0 条关系", { exact: false }),
  ).toBeVisible();
  await expect(
    graph.getByRole("button", { name: "合成甲（1）" }),
  ).toBeVisible();
  await expect(
    graph.getByRole("button", { name: "合成乙（1）" }),
  ).toBeVisible();
});

test("graph export fails closed when a fresh category fails or public co-occurrence disappears", async ({ page }) => {
  let empty = false;
  let failed = false;
  const calls = await setup(page, { emptyGraph: () => empty, failPublic: () => failed });
  await page.goto(origin + "/?view=characters&sort=alphabet");
  await page.getByRole("button", { name: "关系图谱", exact: true }).click();
  const graph = page.getByRole("dialog", { name: "人物关系图谱" });
  await expect(graph.getByText("2 位人物，1 条关系", { exact: false })).toBeVisible();
  const downloads: string[] = [];
  page.on("download", (download) => { downloads.push(download.suggestedFilename()); });

  const before = calls.length;
  failed = true;
  await graph.getByRole("button", { name: "下载 PNG" }).click();
  await expect(graph.getByRole("alert")).toContainText("无法核对公开数据");
  expect(calls.slice(before).filter(({ path }) => path === "/api/records"))
    .toEqual(Array.from({ length: 3 }, () => ({ path: "/api/records", bearer: "" })));
  expect(downloads).toEqual([]);

  failed = false;
  empty = true;
  await graph.getByRole("button", { name: "下载 PNG" }).click();
  await expect(graph.getByRole("alert")).toContainText("公开图谱已失效");
  await expect(graph.getByText("2 位人物，0 条关系", { exact: false })).toBeVisible();
  expect(downloads).toEqual([]);
});

test("closing a graph while an anonymous export check is pending cancels the download", async ({ page }) => {
  let hold: Promise<void> | undefined;
  await setup(page, { holdPublicRecords: () => hold });
  await page.goto(origin + "/?view=characters&sort=alphabet");
  await page.getByRole("button", { name: "关系图谱", exact: true }).click();
  const graph = page.getByRole("dialog", { name: "人物关系图谱" });
  await expect(graph.getByText("2 位人物，1 条关系", { exact: false })).toBeVisible();
  let release!: () => void;
  hold = new Promise<void>((resolve) => { release = resolve; });
  const request = page.waitForRequest((entry) => new URL(entry.url()).pathname === "/api/records");
  const download = page.waitForEvent("download", { timeout: 600 }).catch(() => null);
  await graph.getByRole("button", { name: "下载 PNG" }).click();
  await request;
  await page.keyboard.press("Escape");
  await expect(graph).toHaveCount(0);
  release();
  expect(await download).toBeNull();
});

test("share only exports the independently anonymous published version; fresh revocation blocks download", async ({ page }) => {
  let revoked = false;
  const calls = await setup(page, { revokePublic: () => revoked });
  await page.goto(origin + "/?view=zhengshi&readingRecord=181");
  const reader = page.getByRole("dialog", { name: "史事详情" });
  await expect(reader.getByText("合成受限正文")).toBeVisible();
  const downloads: string[] = [];
  page.on("download", (download) => { downloads.push(download.suggestedFilename()); });
  const downloaded = page.waitForEvent("download");
  await reader.getByRole("button", { name: /分享此篇/ }).click();
  expect((await downloaded).suggestedFilename()).toBe("公开合成史事_史记分享.png");
  expect(calls.filter(({ path }) => /\/181(?:\/versions)?$/.test(path)).slice(-2).map(({ bearer }) => bearer))
    .toEqual(["", ""]);
  revoked = true;
  await reader.getByRole("button", { name: /分享此篇/ }).click();
  await expect(reader.getByRole("alert")).toContainText("无法生成分享卡片");
  expect(downloads).toHaveLength(1);
});

test("relation diagram supports directory search, focus, graph zoom and reset on mobile", async ({
  page,
}) => {
  await setup(page, { authenticated: false });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(origin + "/?view=characters");
  await page.getByRole("button", { name: "关系图谱", exact: true }).click();
  const graph = page.getByRole("dialog", { name: "人物关系图谱" });
  await expect(graph.getByLabel("图谱画布，可拖动与缩放")).toBeVisible();
  await graph.getByRole("searchbox", { name: "搜索人物" }).fill("甲别名");
  await graph.getByRole("button", { name: "合成甲（1）" }).click();
  await expect(graph.getByText("合成乙 · 共同出场 1 次")).toBeVisible();
  await expect(
    graph.getByRole("button", { name: "合成甲（1）" }),
  ).toHaveAttribute("aria-pressed", "true");
  await graph.getByRole("button", { name: "放大", exact: true }).click();
  await graph.getByRole("button", { name: "适应画布", exact: true }).click();
  await graph.getByRole("button", { name: "重置", exact: true }).click();
  await expect(graph.getByRole("searchbox", { name: "搜索人物" })).toHaveValue(
    "",
  );
  await expect(
    graph.getByText("2 位人物，1 条关系", { exact: false }),
  ).toBeVisible();
  expect(
    await graph.evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
  ).toBeTruthy();
});

test("graph review: synthetic eight-person dataset renders in both themes, responsive and exports real PNG", async ({
  page,
}, info) => {
  test.setTimeout(90_000);
  const people = [
    "合成人物甲",
    "合成人物乙",
    "合成人物丙",
    "合成人物丁",
    "合成人物戊",
    "长姓名合成角色己",
    "合成人物庚",
    "合成人物辛",
  ].map((name, i) => ({
    id: 801 + i,
    name,
    nicknames: i === 0 ? ["合成史称甲"] : [],
  }));
  const connections = [
    [0, 1],
    [0, 2],
    [0, 3],
    [0, 4],
    [0, 5],
    [0, 6],
    [1, 2],
    [2, 3],
    [3, 7],
    [5, 7],
    [4, 6],
  ];
  const listRecords = connections.map(([a, b], i) => ({
    ...records[0],
    id: 1000 + i,
    title: "合成共同出场史事" + i,
    content: "合成公开正文",
    related_character_ids: JSON.stringify([people[a!]!.id, people[b!]!.id]),
  })) as unknown as (typeof records)[number][];
  await setup(page, { authenticated: false, listRecords });
  await page.route(
    (url) => url.origin === origin && url.pathname === "/api/characters",
    (route) => route.fulfill({ json: people }),
  );
  for (const [width, height] of [
    [1440, 900],
    [390, 844],
  ] as const) {
    for (const theme of ["light", "dark"] as const) {
      await page.setViewportSize({ width, height });
      await page.emulateMedia({ colorScheme: theme });
      await page.goto(origin + "/?view=characters");
      await page.getByRole("button", { name: "关系图谱", exact: true }).click();
      const graph = page.getByRole("dialog", { name: "人物关系图谱" });
      await expect(graph.getByText("8 位人物，11 条关系。")).toBeVisible();
      await expect(graph.locator(".people-graph-node-disc")).toHaveCount(8);
      await expect(graph.locator(".people-graph-node-ring")).toHaveCount(8);
      await expect(
        graph.locator('[data-person-id="801"] .people-graph-node-label'),
      ).toHaveText("合成人物甲");
      await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
      await page.evaluate(() => document.fonts.ready);
      await graph.screenshot({
        path: info.outputPath(`graph-${width}-${theme}.png`),
      });
      expect(
        await graph.evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
      ).toBeTruthy();
      await graph
        .getByRole("searchbox", { name: "搜索人物" })
        .fill("合成史称甲");
      await expect(
        graph.getByRole("button", { name: "合成人物甲（6）" }),
      ).toBeVisible();
      await graph.getByRole("button", { name: "合成人物甲（6）" }).click();
      await expect(graph.locator(".people-graph-plot .is-related")).toHaveCount(
        6,
      );
      await expect(graph.locator(".people-graph-plot .is-active")).toHaveCount(
        6,
      );
      const selectedNode = graph.locator(".people-graph-plot .is-selected");
      await expect(selectedNode.locator(".people-graph-node-label")).toHaveText(
        "合成人物甲",
      );
      await expect(selectedNode.locator(".people-graph-node-mark")).toHaveText(
        "甲",
      );
      const selectedStyle = await selectedNode
        .locator(".people-graph-node-disc")
        .evaluate((disc) => getComputedStyle(disc).fill);
      const relatedStyle = await graph
        .locator(".is-related .people-graph-node-disc")
        .first()
        .evaluate((disc) => getComputedStyle(disc).fill);
      expect(selectedStyle).not.toBe(relatedStyle);
      if (width === 390 && theme === "dark") {
        await graph.screenshot({
          path: info.outputPath("graph-mobile-search.png"),
        });
        await graph.getByRole("searchbox", { name: "搜索人物" }).fill("");
        await graph.screenshot({
          path: info.outputPath("graph-mobile-selected.png"),
        });
        const download = page.waitForEvent("download");
        await graph.getByRole("button", { name: "下载 PNG" }).click();
        await (
          await download
        ).saveAs(info.outputPath("graph-fresh-export.png"));
      }
      await page.keyboard.press("Escape");
      await expect(graph).toHaveCount(0);
    }
  }
});

test("graph pointer controls move nodes, select, clear, wheel and pinch", async ({
  page,
  browserName,
}) => {
  await setup(page, { authenticated: false });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(origin + "/?view=characters");
  await page.getByRole("button", { name: "关系图谱", exact: true }).click();
  const graph = page.getByRole("dialog", { name: "人物关系图谱" });
  const plot = graph.locator(".people-graph-plot");
  const node = graph.locator('[data-person-id="21"] circle');
  await expect(node).toBeVisible();
  const original = await node.getAttribute("cx");
  const b = (await node.boundingBox())!;
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
  await page.mouse.down();
  await page.mouse.move(b.x + b.width / 2 + 28, b.y + b.height / 2 + 21, {
    steps: 4,
  });
  await page.mouse.up();
  await expect(node).not.toHaveAttribute("cx", original!);
  await node.click();
  await expect(graph.locator(".people-graph-plot .is-selected")).toHaveCount(1);
  const frame = (await plot.boundingBox())!;
  await page.mouse.click(frame.x + 8, frame.y + 8);
  await expect(graph.locator(".people-graph-plot .is-selected")).toHaveCount(0);
  const readZoom = async () =>
    Number((await graph.locator("output").innerText()).replace("%", ""));
  const beforeWheel = await readZoom();
  await page.mouse.move(frame.x + frame.width / 2, frame.y + frame.height / 2);
  await page.mouse.wheel(0, -100);
  await expect.poll(readZoom).toBeGreaterThan(beforeWheel);
  if (browserName === "chromium") {
    // Actual Chromium touch input (not hand-dispatched synthetic DOM events).
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Emulation.setTouchEmulationEnabled", {
      enabled: true,
      maxTouchPoints: 2,
    });
    const x = frame.x + frame.width / 2,
      y = frame.y + frame.height / 2;
    const before = await readZoom();
    await cdp.send("Input.dispatchTouchEvent", {
      type: "touchStart",
      touchPoints: [
        { x: x - 35, y, id: 1 },
        { x: x + 35, y, id: 2 },
      ],
    });
    await cdp.send("Input.dispatchTouchEvent", {
      type: "touchMove",
      touchPoints: [
        { x: x - 67, y, id: 1 },
        { x: x + 67, y, id: 2 },
      ],
    });
    await cdp.send("Input.dispatchTouchEvent", {
      type: "touchEnd",
      touchPoints: [],
    });
    await expect.poll(readZoom).toBeGreaterThan(before);
    await cdp.detach();
  }
  await graph.getByRole("button", { name: "重置", exact: true }).click();
  await expect(graph.getByRole("searchbox", { name: "搜索人物" })).toHaveValue(
    "",
  );
});
