import { expect, test, type Page } from "@playwright/test";

const baseURL = process.env.REACT_TEST_BASE_URL ??
  (process.env.REACT_TEST_DEV_SERVER === "1" ? "http://127.0.0.1:4174" : "http://127.0.0.1:4173");
type Type = "zhengshi" | "waishi" | "xishi";
const makeRecord = (id: number, type: Type, title: string, grade = "八上", date = "2026-11-20") => ({
  id, type, title, grade, date, content: "合成公开正文", honorific: "合成史评",
  status: "approved", access_level: 0, related_character_ids: null,
});
const a = makeRecord(1, "zhengshi", "合成正史甲");
const b = makeRecord(2, "zhengshi", "合成正史乙", "七下", "2026-01-02");
const history = makeRecord(3, "waishi", "合成外史");
const drama = makeRecord(4, "xishi", "合成戏史");
const denied = { ...makeRecord(5, "zhengshi", "不应出现的草稿"), status: "draft" };
const protectedRecord = { ...makeRecord(6, "zhengshi", "换号前可读条目"), access_level: 2, content: "禁止作为阅读正文的附带字段" };
const makeVersion = (recordId: number, status = "published", body = "合成已发布原文", defaultFlag = 1) => ({
  record_id: recordId, status, is_default: defaultFlag, body, notes: "注其一, 注其二", commentary: "史官曰：此为合成评语。",
});

function routeArchive(page: Page, options: {
  select?: (type: Type, bearer: string) => unknown[] | Promise<unknown[]>;
  versions?: (id: number) => unknown[];
  detail?: (id: number) => unknown;
  term?: string;
  role?: string;
  listStatus?: (type: Type) => number;
  detailStatus?: (id: number) => number;
} = {}) {
  const seen: { path: string; query: URLSearchParams; bearer: string }[] = [];
  const disallowed: string[] = [];
  const attach = page.route((url) => url.origin === baseURL && url.pathname.startsWith("/api/"), async (route) => {
    const url = new URL(route.request().url());
    const bearer = route.request().headers().authorization ?? "";
    seen.push({ path: url.pathname, query: url.searchParams, bearer });
    const respond = (json: unknown, status = 200) => route.fulfill({ status, json });
    if (route.request().method() !== "GET" && url.pathname !== "/api/auth/revoke-session") {
      disallowed.push(url.pathname);
      await route.abort();
      return;
    }
    switch (url.pathname) {
      case "/api/auth/me":
        return respond({
          id: bearer.endsWith("first") ? 31 : 32,
          username: bearer.endsWith("first") ? "合成初始账户" : "合成第二账户",
          role: options.role ?? "Reviewer",
          accessLevel: bearer.endsWith("first") ? 2 : 0,
          rosterVerified: false,
        });
      case "/api/auth/revoke-session":
        return respond({ revoked: true });
      case "/api/plugin-credentials":
        return respond([]);
      case "/api/mcp/public/grants":
        return respond({ enabled: true, grants: [] });
      case "/api/record-comments":
        return respond({
          enabled: false,
          posting_open: false,
          notice_version: null,
          privacy_notice: null,
          items: [],
          total: 0,
          page: 1,
          page_size: 20,
        });
      case "/api/record-comments/mine":
        return respond({
          can_post: false,
          items: [],
          total: 0,
          page: 1,
          page_size: 20,
        });
      case "/api/announcements/important":
        return respond({ items: [] });
      case "/api/config/public":
        return respond({ defaultGrade: options.term ?? "八上" });
      case "/api/commemorations/today":
        return respond([]);
      case "/api/characters":
        return respond([{ id: 72, name: "松鼠", nicknames: ["小松"] }]);
      case "/api/topics":
      case "/api/biographies":
      case "/api/committee-history":
      case "/api/timeline":
        return respond([]);
      case "/api/records": {
        const type = url.searchParams.get("type") as Type;
        if (
          !["zhengshi", "waishi", "xishi"].includes(type) ||
          url.searchParams.get("status") !== "approved"
        ) {
          disallowed.push(url.pathname);
          return respond({ error: "invalid test request" }, 400);
        }
        const status = options.listStatus?.(type) ?? 200;
        if (status !== 200) return respond({ error: "unavailable" }, status);
        const fallback =
          type === "zhengshi"
            ? [a, b, denied]
            : type === "waishi"
              ? [history]
              : [drama];
        return respond(await (options.select?.(type, bearer) ?? fallback));
      }
      default: {
        const record = /^\/api\/records\/(\d+)(\/versions|\/relations)?$/.exec(
          url.pathname,
        );
        if (!record) {
          disallowed.push(url.pathname);
          return route.abort();
        }
        const id = Number(record[1]);
        if (record[2] === "/relations") return respond([]);
        const versions = () =>
          (options.versions?.(id) ?? [makeVersion(id)]).map((item, index) => ({
            id: id * 10 + index + 1,
            name: "原文",
            access_level:
              id === protectedRecord.id ? protectedRecord.access_level : 0,
            ...(item as object),
          }));
        if (record[2] === "/versions") return respond(versions());
        const body =
          options.detail?.(id) ??
          [a, b, history, drama, denied, protectedRecord].find(
            (row) => row.id === id,
          );
        const status = options.detailStatus?.(id) ?? 200;
        if (status !== 200) return respond({ error: "restricted" }, status);
        return body
          ? respond(
              url.searchParams.get("view") === "reader"
                ? { record: body, versions: versions() }
                : url.searchParams.get("view") === "reader-title"
                  ? { ...(body as object), kind: "reader-title" }
                  : body,
            )
          : respond({ error: "不存在" }, 404);
      }
    }
  });
  return { attach, seen, disallowed };
}
const article = (page: Page, title: string) => page.getByRole("link", { name: `${title}：阅读全文`, exact: true });

test("the loading timeline follows the desktop and mobile layout", async ({
  page,
}) => {
  let releaseRecords!: (records: unknown[]) => void;
  const records = new Promise<unknown[]>((resolve) => {
    releaseRecords = resolve;
  });
  const api = routeArchive(page, { select: () => records });
  await api.attach;
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(baseURL + "/?view=latest&layout=grid");
  const skeleton = page.locator(".archive-listing-skeleton");
  const columnCount = () =>
    skeleton.evaluate(
      (el) =>
        getComputedStyle(el).gridTemplateColumns.trim().split(/\s+/).length,
    );
  try {
    await expect(skeleton).toBeVisible();
    await expect.poll(columnCount).toBe(2);
    await page.setViewportSize({ width: 390, height: 844 });
    await expect.poll(columnCount).toBe(1);
    await expect(page.locator(".archive-sort__layout")).toBeHidden();
  } finally {
    releaseRecords([a, b]);
  }
  await expect(page.locator(".archive-record-link").first()).toBeVisible();
  await expect(page.locator(".archive-records")).not.toHaveClass(
    /archive-records--masonry/,
  );
});

test("empty archive, search, filter, load failure and access restriction keep distinct states", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.emulateMedia({ colorScheme: "dark" });
  let failing = false;
  let forbidden = false;
  let releaseRecords!: (records: unknown[]) => void;
  let loadingInitialList = true;
  const initialRecords = new Promise<unknown[]>((resolve) => { releaseRecords = resolve; });
  const api = routeArchive(page, {
    select: () => loadingInitialList ? initialRecords : [],
    listStatus: () => failing ? 503 : 200,
    detailStatus: () => forbidden ? 403 : 200,
  });
  await api.attach;
  await page.goto(baseURL + "/?view=waishi");
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await expect(page.getByRole("status", { name: "正在加载史事" })).toBeVisible();
  await expect(page.locator(".archive-listing-skeleton__card")).toHaveCount(4);
  loadingInitialList = false;
  releaseRecords([]);
  const empty = page.locator(".ui-state--empty-editorial");
  await expect(empty.getByText("外史 · 卷帙待续")).toBeVisible();
  await expect(empty.getByRole("heading", { name: "此卷尚无记载" })).toBeVisible();
  await expect(empty.getByText("未载之事，亦待执笔。")).toBeVisible();
  await expect(empty.getByRole("link", { name: "浏览正史" })).toBeVisible();
  await expect(empty.getByRole("link", { name: "提交草稿" })).toBeVisible();
  await expect(page.getByRole("combobox", { name: "排序方式" })).toBeVisible();
  await page.screenshot({ path: "test-results/archive-empty-desktop-dark.png", fullPage: true });

  await page.emulateMedia({ colorScheme: "light" });
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  await expect(page.locator(".site-navigation")).toHaveCSS("opacity", "0");
  await page.screenshot({ path: "test-results/archive-empty-mobile-light.png", fullPage: false });
  await page.emulateMedia({ colorScheme: "dark" });
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await page.screenshot({ path: "test-results/archive-empty-mobile-dark.png", fullPage: false });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.emulateMedia({ colorScheme: "light" });
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  await page.screenshot({ path: "test-results/archive-empty-desktop-light.png", fullPage: true });

  await page.getByRole("button", { name: /检索/ }).first().click();
  const search = page.getByRole("dialog", { name: "史海钩沉" });
  await search.getByRole("searchbox", { name: "搜索史事关键词" }).fill("不存在的史事");
  await expect(search.getByRole("heading", { name: "未寻得相关史事" })).toBeVisible();
  await search.getByRole("radio", { name: "时间" }).click();
  await expect(search.getByRole("heading", { name: "当前筛选条件下暂无史事" })).toBeVisible();
  await search.getByRole("button", { name: "关闭对话框" }).click();

  failing = true;
  await page.reload();
  const editorialError = page.locator(".ui-state--error-editorial");
  await expect(editorialError).toContainText("史事加载失败");
  await expect(editorialError.getByRole("button", { name: "重试" })).toBeVisible();
  failing = false;
  forbidden = true;
  await page.goto(baseURL + "/?view=waishi&readingRecord=3");
  const reader = page.getByRole("dialog", { name: "史事详情" });
  await expect(reader.getByRole("alert")).toContainText("当前账户无权访问此史事");
  await expect(reader.getByRole("link", { name: "登录账户" })).toBeVisible();
  expect(api.disallowed).toEqual([]);
});

test("topic archive empty state follows the centered editorial design", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.emulateMedia({ colorScheme: "dark" });
  const api = routeArchive(page, { select: () => [] });
  await api.attach;
  await page.goto(baseURL + "/?view=topics");
  const empty = page.locator(".ui-state--empty-editorial");
  await expect(empty.getByText("专题史 · 卷帙待续")).toBeVisible();
  await expect(empty.getByRole("heading", { name: "此卷尚无专题" })).toBeVisible();
  await expect(empty.getByText("本栏目暂无可供阅读的专题史。")).toBeVisible();
  await expect(empty.getByText("未载之事，亦待执笔。")).toBeVisible();
  await expect(empty.getByRole("link", { name: "浏览正史" })).toBeVisible();
  await expect(empty.getByRole("link", { name: "提交草稿" })).toBeVisible();
  const desktopMetrics = await empty.evaluate((element) => {
    const icon = element.querySelector<SVGElement>(".ui-state__empty-icon svg")!;
    const title = element.querySelector("h2")!;
    const rect = element.getBoundingClientRect();
    return {
      height: rect.height,
      width: rect.width,
      border: getComputedStyle(element).borderTopWidth,
      background: getComputedStyle(element).backgroundColor,
      align: getComputedStyle(element).textAlign,
      iconWidth: icon.getBoundingClientRect().width,
      titleSize: getComputedStyle(title).fontSize,
    };
  });
  expect(desktopMetrics.height).toBeGreaterThanOrEqual(320);
  expect(desktopMetrics.height).toBeLessThanOrEqual(360);
  expect(desktopMetrics.border).toBe("0px");
  expect(desktopMetrics.background).toBe("rgba(0, 0, 0, 0)");
  expect(desktopMetrics.align).toBe("center");
  expect(desktopMetrics.iconWidth).toBeGreaterThanOrEqual(72);
  expect(desktopMetrics.iconWidth).toBeLessThanOrEqual(80);
  expect(desktopMetrics.titleSize).toBe("24px");
  await page.screenshot({ path: "test-results/topic-empty-after-desktop-dark.png", fullPage: true });

  await page.emulateMedia({ colorScheme: "light" });
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  await page.screenshot({ path: "test-results/topic-empty-after-desktop-light.png", fullPage: true });

  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  await expect(empty).toBeVisible();
  expect(await page.locator("html").evaluate((element) => element.scrollWidth <= window.innerWidth)).toBe(true);
  await page.screenshot({ path: "test-results/topic-empty-after-mobile-light.png", fullPage: true });
  await page.emulateMedia({ colorScheme: "dark" });
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await page.screenshot({ path: "test-results/topic-empty-after-mobile-dark.png", fullPage: true });
  expect(api.disallowed).toEqual([]);
});

test("preserves legacy home, configured term and approved category filters in URL history", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const api = routeArchive(page, { term: "七下" });
  await api.attach;
  await page.goto(baseURL + "/");
  await expect(page.getByRole("heading", { name: "15班史记", level: 1 })).toBeVisible();
  await expect(article(page, b.title)).toBeVisible();
  await expect(article(page, a.title)).toHaveCount(0);
  await expect(article(page, denied.title)).toHaveCount(0);
  const categories = page.getByRole("navigation", { name: "史事与栏目" });
  await expect(categories.getByRole("group", { name: "史事", exact: true })).toBeVisible();
  await categories.getByRole("link", { name: "正史", exact: true }).click();
  await expect(article(page, a.title)).toBeVisible();
  await expect(article(page, b.title)).toBeVisible();
  const terms = page.getByRole("group", { name: "选择学期" });
  await expect(terms).toBeVisible();
  await terms.getByRole("link", { name: "八上", exact: true }).click();
  await expect(page).toHaveURL(/view=grade.*grade=/);
  await expect(
    terms.getByRole("link", { name: "八上", exact: true }),
  ).toHaveAttribute("aria-current", "page");
  await expect(article(page, a.title)).toBeVisible();
  await expect(article(page, b.title)).toHaveCount(0);
  await categories.getByRole("link", { name: "外史" }).click();
  await expect(article(page, history.title)).toBeVisible();
  await expect(article(page, a.title)).toHaveCount(0);
  await categories.getByRole("link", { name: "戏史" }).click();
  await expect(article(page, drama.title)).toBeVisible();
  expect(api.seen.filter((r) => r.path === "/api/records").map((r) => r.query.get("type")))
    .toEqual(expect.arrayContaining(["zhengshi", "waishi", "xishi"]));
  expect(api.disallowed).toEqual([]);
  await page.goBack();
  await expect(article(page, history.title)).toBeVisible();
  await page.goForward();
  await expect(article(page, drama.title)).toBeVisible();
});

test("latest selects ten dated entries of regular history and records controls keep old URL keys", async ({
  page,
}) => {
  const dated: (Omit<ReturnType<typeof makeRecord>, "related_character_ids"> & {
    related_character_ids: string | null;
  })[] = Array.from({ length: 12 }, (_, i) =>
    makeRecord(
      81 + i,
      "zhengshi",
      `合成史事 ${i + 1}`,
      "七上",
      `2026-11-${String(i + 1).padStart(2, "0")}`,
    ),
  );
  dated[0]!.content = "小松";
  dated[1]!.related_character_ids = "[72]";
  const api = routeArchive(page, {
    select: (type) =>
      type === "zhengshi"
        ? [...dated, makeRecord(100, "zhengshi", "无日期", "七上", ""), denied]
        : [history, drama],
  });
  await api.attach;
  await page.goto(baseURL + "/history/index.html?view=latest&source=fixture");
  await expect(page).toHaveURL(/\/\?view=latest/);
  const links = page.getByRole("link", { name: "阅读全文", exact: false });
  await expect(links).toHaveCount(10);
  await expect(links.first()).toHaveAccessibleName("合成史事 12：阅读全文");
  await expect(links.last()).toHaveAccessibleName("合成史事 3：阅读全文");
  expect(
    api.seen
      .filter((r) => r.path === "/api/records")
      .every((r) => r.query.get("type") === "zhengshi"),
  ).toBe(true);
  await expect(page.locator(".archive-sort__layout")).toBeVisible();
  const latestRecordRequests = api.seen.filter(
    (r) => r.path === "/api/records",
  ).length;
  await page.locator(".archive-sort__layout button").nth(1).click();
  await expect(page).toHaveURL(/layout=grid/);
  await expect(page.locator(".archive-records")).toHaveClass(
    /archive-records--masonry/,
  );
  await expect
    .poll(() => api.seen.filter((r) => r.path === "/api/records").length)
    .toBe(latestRecordRequests);
  await page.locator(".archive-sort__layout button").nth(0).click();
  await expect(page).not.toHaveURL(/layout=grid/);
  await page.getByRole("link", { name: "正史", exact: true }).click();
  await expect(links).toHaveCount(13);
  await page.getByRole("combobox", { name: "排序方式" }).click();
  await page.getByRole("option", { name: "涉及人物最多" }).click();
  await page.getByRole("button", { name: "升序", exact: false }).click();
  await expect(links.first()).toHaveAccessibleName("合成史事 1：阅读全文");
  const query = new URL(page.url()).searchParams;
  expect(query.get("recordSort")).toBe("characters");
  expect(query.get("recordOrder")).toBe("desc");
  expect(query.get("source")).toBe("fixture");
  await page.locator(".archive-sort__layout button").nth(1).click();
  await expect(
    page.locator(".archive-sort__layout button").nth(0),
  ).toHaveAttribute("aria-pressed", "false");
  await expect(
    page.locator(".archive-sort__layout button").nth(1),
  ).toHaveAttribute("aria-pressed", "true");
  await expect(
    page.locator(".archive-sort__layout button").nth(1),
  ).toHaveAttribute("aria-label", "双列瀑布流布局");
  await expect(page).toHaveURL(/layout=grid/);
  const layout = page.locator(".archive-records");
  await expect(layout).toHaveClass(/archive-records--masonry/);
  await expect(layout.locator(".archive-timeline-node")).toHaveCount(13);
});

test("rapid archive sort and direction preserve both query updates and history", async ({
  page,
}) => {
  const api = routeArchive(page);
  await api.attach;
  await page.goto(baseURL + "/?view=zhengshi&source=fixture&unknown=retained");
  const sort = page.getByRole("combobox", { name: "排序方式" });
  const direction = page.locator(".archive-sort__direction");
  await expect(direction).toHaveAttribute("aria-pressed", "false");
  await sort.click();
  const option = page.getByRole("option", { name: "涉及人物最多" });
  await option.focus();
  await option.evaluate((el) => {
    const toggle = document.querySelector<HTMLButtonElement>(
      ".archive-sort__direction",
    );
    if (!toggle) throw new Error("Missing archive direction toggle");
    el.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "Enter",
        bubbles: true,
        cancelable: true,
      }),
    );
    toggle.click();
  });
  await expect(page).toHaveURL(
    (url) =>
      url.searchParams.get("recordSort") === "characters" &&
      url.searchParams.get("recordOrder") === "desc" &&
      url.searchParams.get("source") === "fixture" &&
      url.searchParams.get("unknown") === "retained",
  );
  await expect(direction).toHaveAttribute("aria-pressed", "true");
  await page.goBack();
  await expect(page).toHaveURL(
    (url) =>
      url.searchParams.get("recordSort") === "characters" &&
      url.searchParams.get("recordOrder") === null &&
      url.searchParams.get("source") === "fixture" &&
      url.searchParams.get("unknown") === "retained",
  );
  await page.goBack();
  await expect(page).toHaveURL(
    (url) =>
      url.searchParams.get("recordSort") === null &&
      url.searchParams.get("recordOrder") === null &&
      url.searchParams.get("source") === "fixture",
  );
  await page.goForward();
  await page.goForward();
  await expect(page).toHaveURL(
    (url) =>
      url.searchParams.get("recordSort") === "characters" &&
      url.searchParams.get("recordOrder") === "desc" &&
      url.searchParams.get("source") === "fixture",
  );
});

test("measured masonry cards keep independent columns, centered nodes and mobile URL layout preference", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1600 });
  const records = [
    {
      ...makeRecord(201, "zhengshi", "长篇史事", "八上", "2026-01-01"),
      content: "长篇正文。\n".repeat(46),
    },
    {
      ...makeRecord(202, "zhengshi", "短篇史事甲", "八上", "2026-01-02"),
      content: "短正文。",
    },
    {
      ...makeRecord(203, "zhengshi", "短篇史事乙", "八上", "2026-01-03"),
      content: "短正文。",
    },
    {
      ...makeRecord(204, "zhengshi", "短篇史事丙", "八上", "2026-01-04"),
      content: "短正文。",
    },
    {
      ...makeRecord(
        205,
        "zhengshi",
        "长篇史事丁：用于验证双列长标题自然换行而不影响原有摘要边界",
        "八上",
        "2026-01-05",
      ),
      content: "另一段长正文。\n".repeat(28),
    },
    {
      ...makeRecord(206, "zhengshi", "同日史事", "八上", "2026-01-01"),
      content: "同日短正文。",
    },
    {
      ...makeRecord(207, "zhengshi", "日期未知史事", "八上", ""),
      content: "未知日期短正文。",
    },
  ];
  const api = routeArchive(page, {
    select: (type) => (type === "zhengshi" ? records : []),
  });
  await api.attach;
  await page.goto(baseURL + "/?view=zhengshi&layout=list");
  const cards = page.locator(".archive-record");
  await expect(cards).toHaveCount(records.length);
  await expect(page.getByText("日期未录", { exact: true })).toBeVisible();
  const preview = cards.first().locator(".archive-preview");
  await expect(preview).toHaveClass(/is-overflowing/);
  await expect(preview).toHaveText(/…$/u);
  expect(
    await preview.evaluate(
      (element) => element.scrollHeight <= element.clientHeight + 1,
    ),
  ).toBe(true);
  const singlePreviewHeight = await preview.evaluate(
    (element) =>
      Number.parseFloat(getComputedStyle(element).maxHeight) /
      Number.parseFloat(getComputedStyle(element).fontSize),
  );
  expect(singlePreviewHeight).toBeCloseTo(16.2, 1);
  await expect(cards.nth(1).locator(".archive-preview")).not.toHaveClass(
    /is-overflowing/,
  );
  await page.evaluate(() => {
    document.documentElement.dataset.theme = "light";
  });
  await page.screenshot({
    path: "artifacts/史事单列-桌面.png",
    fullPage: false,
  });
  await preview.screenshot({ path: "artifacts/正文预览截断与渐变.png" });

  const requestCount = api.seen.filter(
    ({ path }) => path === "/api/records",
  ).length;
  await page.locator(".archive-sort__layout button").nth(1).click();
  await expect(page).toHaveURL(/layout=grid/);
  const masonry = page.locator(".archive-records--masonry");
  await expect(masonry.locator(".archive-timeline-node")).toHaveCount(
    records.length,
  );
  const gridPreviewHeight = await masonry
    .locator(".archive-preview")
    .first()
    .evaluate(
      (element) =>
        Number.parseFloat(getComputedStyle(element).maxHeight) /
        Number.parseFloat(getComputedStyle(element).fontSize),
    );
  expect(gridPreviewHeight).toBeCloseTo(24, 1);
  await expect(masonry.locator(".archive-preview").first()).toHaveText(/…$/u);
  expect(
    await masonry
      .locator(".archive-preview")
      .first()
      .evaluate((element) => element.scrollHeight <= element.clientHeight + 1),
  ).toBe(true);
  await expect(masonry.getByText("日期未录", { exact: true })).toBeVisible();
  await expect
    .poll(() =>
      page.evaluate(() => {
        const items = [
          ...document.querySelectorAll<HTMLElement>(".archive-record"),
        ];
        const first = items[0]?.getBoundingClientRect();
        const next = items[1]?.getBoundingClientRect();
        const third = items[2]?.getBoundingClientRect();
        const firstColumn = items[0]?.dataset.column;
        return Boolean(
          first &&
          next &&
          third &&
          first.height > 500 &&
          items[1]?.dataset.column === "1" &&
          items[2]?.dataset.column === "1" &&
          third.top < first.bottom &&
          firstColumn === "0",
        );
      }),
    )
    .toBe(true);
  const alignment = await page.locator(".archive-record").evaluateAll((items) =>
    items.every((item) => {
      const node = item
        .querySelector(".archive-timeline-node")!
        .getBoundingClientRect();
      const date = item.querySelector(".archive-date")!.getBoundingClientRect();
      return (
        Math.abs(node.top + node.height / 2 - (date.top + date.height / 2)) < 2
      );
    }),
  );
  expect(alignment).toBe(true);
  const mirroredDates = await page
    .locator(".archive-record")
    .evaluateAll((items) =>
      items.every((item) => {
        const date = item
          .querySelector(".archive-date")!
          .getBoundingClientRect();
        const card = item
          .querySelector(".archive-record-link")!
          .getBoundingClientRect();
        return item.getAttribute("data-column") === "0"
          ? Math.abs(date.right - (card.right - 32)) < 2
          : Math.abs(date.left - (card.left + 32)) < 2;
      }),
    );
  expect(mirroredDates).toBe(true);
  const assertTitleAlignment = async (grid: boolean) => {
    const result = await cards.evaluateAll((items, grid) => {
      let wraps = false;
      const aligned = items.every((item) => {
        const title = item.querySelector<HTMLElement>(".archive-card-title")!;
        const date = item.querySelector<HTMLElement>(".archive-date")!;
        const body = item.querySelector<HTMLElement>(".archive-preview")!;
        const more = item.querySelector<HTMLElement>(".archive-more")!;
        const end = grid && item.getAttribute("data-column") === "0";
        const box = title.getBoundingClientRect();
        const range = document.createRange();
        range.selectNodeContents(title);
        const lines = [...range.getClientRects()];
        if (lines.length > 1) wraps = true;
        const edge = (rect: DOMRect) => (end ? rect.right : rect.left);
        const leftAligned = (element: HTMLElement) =>
          ["start", "left"].includes(getComputedStyle(element).textAlign);
        return (
          title.scrollWidth <= title.clientWidth + 1 &&
          lines.every((line) => Math.abs(edge(line) - edge(box)) < 2) &&
          Math.abs(edge(date.getBoundingClientRect()) - edge(box)) < 2 &&
          leftAligned(body) &&
          leftAligned(more)
        );
      });
      return { aligned, wraps };
    }, grid);
    expect(result.aligned).toBe(true);
    expect(result.wraps).toBe(true);
  };
  await assertTitleAlignment(true);
  const distinctSameDayNodes = await page
    .locator(".archive-record")
    .evaluateAll((items) => {
      const sameDay = items.filter((item) =>
        /2026年1月1日/.test(item.textContent ?? ""),
      );
      return (
        sameDay.length === 2 &&
        Math.abs(
          sameDay[0]!
            .querySelector(".archive-timeline-node")!
            .getBoundingClientRect().top -
            sameDay[1]!
              .querySelector(".archive-timeline-node")!
              .getBoundingClientRect().top,
        ) >= 14
      );
    });
  expect(distinctSameDayNodes).toBe(true);
  await expect
    .poll(() => api.seen.filter(({ path }) => path === "/api/records").length)
    .toBe(requestCount);
  await page.screenshot({
    path: "artifacts/史事双列瀑布流-桌面.png",
    fullPage: false,
  });
  await page
    .locator(".archive-records")
    .screenshot({ path: "artifacts/左右镜像日期与独立节点.png" });

  for (const width of [320, 375, 390, 430]) {
    await page.setViewportSize({ width, height: 844 });
    await expect(page.locator(".archive-sort__layout")).toBeHidden();
    await expect(page.locator(".archive-records")).toHaveAttribute(
      "aria-label",
      "史事时间轴",
    );
    // CSS hides the controls before ResizeObserver's layout frame commits
    // the actual one-column positions and available widths.
    await expect
      .poll(
        () =>
          cards.evaluateAll((items, recordCount) => {
            const boxes = items.map((item) => item.getBoundingClientRect());
            const first = boxes[0];
            return Boolean(
              first &&
              items.length === recordCount &&
              !items[0]?.parentElement?.classList.contains(
                "archive-records--masonry",
              ) &&
              items.every((item) => item.getAttribute("data-column") === "0") &&
              boxes.every((box, index) => {
                const previous = boxes[index - 1];
                return (
                  box.width > 0 &&
                  box.height > 0 &&
                  Math.abs(box.left - first.left) <= 1 &&
                  Math.abs(box.right - first.right) <= 1 &&
                  (!previous || box.top >= previous.bottom - 1)
                );
              }),
            );
          }, records.length),
        {
          message: `${width}px records settle into one aligned column without overlap`,
          timeout: 2_000,
        },
      )
      .toBe(true);
    await expect(page.locator(".archive-timeline-node")).toHaveCount(
      records.length,
    );
    await assertTitleAlignment(false);
    const hasOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth,
    );
    expect(hasOverflow, `horizontal overflow at ${width}px`).toBe(false);
    if (width === 390)
      await page.screenshot({
        path: "artifacts/史事单列-移动端.png",
        fullPage: false,
      });
  }
  await page.setViewportSize({ width: 1440, height: 1600 });
  await expect(page.locator(".archive-records--masonry")).toBeVisible();
  await page.reload();
  await expect(page.locator(".archive-records--masonry")).toBeVisible();
  await page.locator(".archive-sort__layout button").nth(0).click();
  await page.reload();
  await expect(page.locator(".archive-records--masonry")).toHaveCount(0);
});

test("layout control is icon-only, keyboard accessible and controlled by the URL", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.addInitScript(() =>
    localStorage.setItem("15class-history-layout", "list"),
  );
  const api = routeArchive(page);
  await api.attach;
  await page.goto(baseURL + "/?view=zhengshi");
  const controls = page.locator(".archive-sort__layout button");
  const single = controls.nth(0);
  const dual = controls.nth(1);
  await expect(single).toHaveAttribute("aria-label", "单列布局");
  await expect(dual).toHaveAttribute("aria-label", "双列瀑布流布局");
  await expect(single).toHaveAttribute("title", "单列布局");
  await expect(dual).toHaveAttribute("title", "双列瀑布流布局");
  expect(
    await controls.evaluateAll((buttons) =>
      buttons.every(
        (button) =>
          button.textContent?.trim() === "" && !!button.querySelector("svg"),
      ),
    ),
  ).toBe(true);
  await expect(single).toHaveAttribute("aria-pressed", "true");
  await expect(dual).toHaveAttribute("aria-pressed", "false");
  const requestCount = api.seen.filter(
    ({ path }) => path === "/api/records",
  ).length;
  await dual.focus();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/layout=grid/);
  await expect(dual).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator(".archive-records--masonry")).toBeVisible();
  await expect
    .poll(() => api.seen.filter(({ path }) => path === "/api/records").length)
    .toBe(requestCount);
  expect(
    await page.evaluate(() => localStorage.getItem("15class-history-layout")),
  ).toBe("list");
  await page.reload();
  await expect(page.locator(".archive-records--masonry")).toBeVisible();
  await page.locator(".archive-sort__layout button").nth(0).click();
  await expect(page).not.toHaveURL(/layout=grid/);
  await expect(page.locator(".archive-records--masonry")).toHaveCount(0);
  expect(
    await page.evaluate(() => localStorage.getItem("15class-history-layout")),
  ).toBe("list");
});

test("reader opens a published default, escapes literal text, restores focus and history", async ({ page }) => {
  const api = routeArchive(page, {
    versions: (id) => [
      makeVersion(id, "draft", "未发布正文"),
      makeVersion(id, "published", "[b]卷首[/b]\n[poem]合成诗歌[/poem]\n<article>字面内容</article>\n[链接](https://example.test/reading)", 1),
      makeVersion(id, "published", "非默认版本", 0),
    ],
  });
  await api.attach;
  await page.goto(baseURL + "/?view=zhengshi&source=fixture");
  const cover = page.locator(".volume-header");
  await expect(cover).toBeVisible();
  const catalog = page.locator(".archive-catalog");
  await expect(catalog).toBeVisible();
  const catalogNode = await catalog.elementHandle();
  await article(page, a.title).click();
  const reader = page.getByRole("dialog", { name: "史事详情" });
  await expect(reader).toBeVisible();
  await expect(cover).toHaveCount(1);
  expect(await catalogNode!.evaluate((element) => element.isConnected)).toBe(true);
  await expect(reader.getByRole("heading", { name: a.title })).toBeVisible();
  await expect(
    reader
      .getByRole("navigation", { name: "面包屑" })
      .locator('[aria-current="page"]'),
  ).toHaveText(a.title);
  await expect(reader.getByRole("link", { name: "加入我们" })).toHaveAttribute(
    "href",
    "/joinus",
  );
  await expect(reader.getByRole("link", { name: "编纂宪章" })).toHaveAttribute(
    "href",
    "/principle",
  );
  expect(new URL(page.url()).searchParams.get("source")).toBe("fixture");
  await expect(reader.locator("strong")).toHaveText("卷首");
  await expect(reader.locator(".archive-poem")).toHaveText("合成诗歌");
  await expect(reader.getByText("<article>字面内容</article>")).toBeVisible();
  await expect(reader.getByText("史官曰：此为合成评语。")).toBeVisible();
  await expect(reader.getByRole("region", { name: "史官注释" })).toContainText("注其二");
  await expect(reader.getByRole("link", { name: "链接" })).toHaveAttribute("rel", "noopener noreferrer");
  await expect(reader.getByText("未发布正文")).toHaveCount(0);
  await expect(reader.getByText("非默认版本")).toHaveCount(0);
  await expect(page).toHaveURL(/readingRecord=1/);
  await page.keyboard.press("Escape");
  await expect(reader).toHaveCount(0);
  await expect(article(page, a.title)).toBeFocused();
  expect(await catalogNode!.evaluate((element) => element.isConnected)).toBe(true);
  await expect(page).not.toHaveURL(/readingRecord=/);
  await page.goForward();
  await expect(reader.getByRole("heading", { name: a.title })).toBeVisible();
  await page.goBack();
  await expect(reader).toHaveCount(0);
});

test("long reader versions scroll inside a narrow mobile tab row", async ({
  page,
}) => {
  const names = Array.from(
    { length: 7 },
    (_, i) => `合成版本${i + 1}：长名称用于验收移动端横向标签滚动`,
  );
  await routeArchive(page, {
    versions: (id) =>
      names.map((name, i) => ({
        ...makeVersion(
          id,
          "published",
          `合成版本正文 ${i + 1}`,
          i === 0 ? 1 : 0,
        ),
        name,
      })),
  }).attach;
  await page.setViewportSize({ width: 320, height: 680 });
  await page.goto(baseURL + "/?view=zhengshi&readingRecord=1");
  const reader = page.getByRole("dialog", { name: "史事详情" });
  const tabs = reader.getByRole("tablist", { name: "史事阅读版本" });
  const first = tabs.getByRole("tab", { name: names[0]!, exact: true });
  const last = tabs.getByRole("tab", { name: names[6]!, exact: true });
  await expect(tabs.getByRole("tab")).toHaveCount(7);
  await expect(first).toHaveAttribute("aria-selected", "true");
  expect(await tabs.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(
    true,
  );
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(320);
  await first.focus();
  await page.keyboard.press("End");
  await expect(last).toBeFocused();
  await expect(last).toHaveAttribute("aria-selected", "true");
  await expect(
    reader.getByText("合成版本正文 7", { exact: true }),
  ).toBeVisible();
  await expect
    .poll(() => tabs.evaluate((el) => el.scrollLeft))
    .toBeGreaterThan(0);
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(320);
});

test("old article deep link refuses drafts, foreign version and no accessible published version", async ({ page }) => {
  const api = routeArchive(page, { versions: (id) => [makeVersion(id + 1), makeVersion(id, "withdrawn")] });
  await api.attach;
  await page.goto(baseURL + "/history/index.html?view=zhengshi&readingRecord=1&source=fixture");
  let reader = page.getByRole("dialog", { name: "史事详情" });
  await expect(reader.getByText("史事暂不可访问")).toBeVisible();
  await expect(reader.getByText("合成已发布原文")).toHaveCount(0);
  await reader.getByRole("button", { name: "返回" }).click();
  await expect(page).toHaveURL(baseURL + "/?view=zhengshi&source=fixture");
  await page.goto(baseURL + "/?view=zhengshi&readingRecord=5");
  reader = page.getByRole("dialog", { name: "史事详情" });
  await expect(reader.getByText("史事暂不可访问")).toBeVisible();
  await expect(reader.getByText(denied.title)).toHaveCount(0);
  await expect(
    reader
      .getByRole("navigation", { name: "面包屑" })
      .locator('[aria-current="page"]'),
  ).toHaveText("史事详情");
  expect(api.seen.some(({ path }) => path === "/api/records/5/versions")).toBe(false);
});

test("does not reuse a stale authorized list on API errors or a switch to a different account", async ({ page }) => {
  let failure = false;
  await page.addInitScript(() => {
    if (!localStorage.getItem("site_token")) localStorage.setItem("site_token", "fixture-first");
  });
  const api = routeArchive(page, {
    select: (type, bearer) => type === "waishi" ? [history] : bearer === "Bearer fixture-first"
      ? [{ ...a, content: "审核权限下的未出版预览" }, protectedRecord, denied] : [a, denied],
    listStatus: (type) => failure && type === "zhengshi" ? 503 : 200,
    versions: (id) => [makeVersion(id, "draft", "禁止作为阅读正文的附带字段"), makeVersion(id, "published", "该账户获准的发布原文", 0)],
  });
  await api.attach;
  await page.goto(baseURL + "/?view=zhengshi");
  await expect(article(page, protectedRecord.title)).toBeVisible();
  await expect(page.getByText("审核权限下的未出版预览")).toHaveCount(0);
  await expect(page.getByText(protectedRecord.content)).toHaveCount(0);
  await expect(article(page, denied.title)).toHaveCount(0);
  await article(page, protectedRecord.title).click();
  const reader = page.getByRole("dialog", { name: "史事详情" });
  await expect(reader.getByText("该账户获准的发布原文")).toBeVisible();
  expect(
    api.seen
      .filter(
        ({ path, query }) =>
          path === "/api/records/6" && query.get("view") === "reader",
      )
      .map(({ bearer }) => bearer),
  ).toEqual(["Bearer fixture-first"]);
  await page.goBack();
  await expect(reader).toHaveCount(0);
  await page.getByRole("link", { name: "外史", exact: true }).click();
  await expect(article(page, history.title)).toBeVisible();
  failure = true;
  await page.goBack();
  await expect(page.getByText("史事加载失败")).toBeVisible();
  await expect(article(page, protectedRecord.title)).toHaveCount(0);
  await expect(article(page, a.title)).toHaveCount(0);
  failure = false;
  await page.getByRole("button", { name: "重试" }).click();
  await expect(article(page, protectedRecord.title)).toBeVisible();
  await page.evaluate(() => {
    const newValue = "fixture-second";
    localStorage.setItem("site_token", newValue);
    window.dispatchEvent(new StorageEvent("storage", {
      key: "site_token", oldValue: "fixture-first", newValue, storageArea: localStorage,
    }));
  });
  await expect(page.getByLabel("账户菜单：合成第二账户")).toBeVisible();
  await expect(article(page, a.title)).toBeVisible();
  await expect(article(page, protectedRecord.title)).toHaveCount(0);
  await expect(page.getByText("该账户获准的发布原文")).toHaveCount(0);
  expect(api.disallowed).toEqual([]);
});

test("mobile archive sheet stages, confirms and cancels category and term changes", async ({ page }) => {
  await page.setViewportSize({ width: 395, height: 651 });
  await routeArchive(page).attach;
  await page.goto(baseURL + "/?view=grade&grade=八上&layout=grid&source=fixture");
  await expect(article(page, a.title)).toBeVisible();
  await expect(page.getByRole("navigation", { name: "史事与栏目" })).toBeHidden();
  const trigger = page.getByRole("button", { name: /打开浏览档案/ });
  await trigger.click();
  const sheet = page.getByRole("dialog", { name: "浏览档案" });
  await expect(sheet).toBeVisible();
  await expect(sheet).toHaveCSS("transform", "matrix(1, 0, 0, 1, 0, 0)");
  await expect(sheet.getByRole("button", { name: "查看八上正史" })).toBeVisible();
  const box = await sheet.boundingBox();
  expect(box?.x ?? -1).toBe(0);
  expect((box?.y ?? 0) + (box?.height ?? 0)).toBeLessThanOrEqual(651);
  await sheet.getByRole("button", { name: "委员会史" }).click();
  await expect(sheet.getByRole("button", { name: "查看委员会史" })).toBeVisible();
  await sheet.getByRole("button", { name: "查看委员会史" }).click();
  await expect(page).toHaveURL(/view=committee/);
  await expect(page).toHaveURL(/source=fixture/);
  await expect(sheet).toBeHidden();
  await expect(trigger).toBeFocused();

  await trigger.click();
  await sheet.getByRole("button", { name: "正史", exact: true }).click();
  await expect(sheet.getByRole("button", { name: "查看全部正史" })).toBeVisible();
  await sheet.getByRole("button", { name: "七下" }).click();
  await expect(sheet.getByRole("button", { name: "查看七下正史" })).toBeVisible();
  await sheet.getByRole("button", { name: "关闭对话框" }).click();
  await expect(page).toHaveURL(/view=committee/);
  await expect(sheet).toBeHidden();
  await expect(trigger).toBeFocused();

  await trigger.click();
  await sheet.getByRole("button", { name: "正史", exact: true }).click();
  await sheet.getByRole("button", { name: "七下" }).click();
  await sheet.getByRole("button", { name: "查看七下正史" }).click();
  await expect(page).toHaveURL(/view=grade/);
  await expect.poll(() => new URL(page.url()).searchParams.get("grade")).toBe("七下");
  await expect(article(page, b.title)).toBeVisible();
  await expect(article(page, a.title)).toHaveCount(0);

  await trigger.click();
  await sheet.getByRole("button", { name: "统计" }).click();
  await page.keyboard.press("Escape");
  await expect(sheet).toBeHidden();
  await expect(page).toHaveURL(/view=grade/);
  await expect.poll(() => new URL(page.url()).searchParams.get("grade")).toBe("七下");
  await expect(trigger).toBeFocused();

  await trigger.click();
  await expect(sheet).toBeVisible();
  await page.mouse.click(197, 8);
  await expect(sheet).toBeHidden();
  await expect(page).toHaveURL(/view=grade/);
  await expect.poll(() => new URL(page.url()).searchParams.get("grade")).toBe("七下");

  await article(page, b.title).click();
  const reader = page.getByRole("dialog", { name: "史事详情" });
  const title = reader.getByRole("heading", { name: b.title });
  await expect(title).toBeVisible();
  await expect(title).toHaveCSS("font-weight", "500");
  await reader.getByRole("button", { name: "返回" }).click();
  await expect(reader).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(395);
});

test("archive navigation adapts at mobile, tablet and desktop widths", async ({ page }) => {
  await routeArchive(page).attach;
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(baseURL + "/?view=zhengshi");
  const desktop = page.getByRole("navigation", { name: "史事与栏目" });
  const trigger = page.getByRole("button", { name: /打开浏览档案/ });
  for (const width of [320, 375, 390, 395, 430, 767, 768, 769, 1024, 1280, 1440, 1920]) {
    await page.setViewportSize({ width, height: width === 395 ? 651 : 900 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth), `page overflow at ${width}px`).toBeLessThanOrEqual(width);
    if (width < 768) {
      await expect(desktop, `desktop links at ${width}px`).toBeHidden();
      await expect(trigger, `mobile selector at ${width}px`).toBeVisible();
    } else {
      await expect(desktop, `desktop links at ${width}px`).toBeVisible();
      await expect(trigger, `mobile selector at ${width}px`).toBeHidden();
      for (const label of ["史事", "史书栏目", "资料与统计"]) {
        const group = desktop.getByRole("group", { name: label });
        await expect(group).toBeVisible();
        const box = await group.boundingBox();
        expect(box?.x ?? -1, `${label} group off-screen at ${width}px`).toBeGreaterThanOrEqual(0);
        expect((box?.x ?? 0) + (box?.width ?? 0), `${label} group overflows at ${width}px`).toBeLessThanOrEqual(width);
      }
    }
  }

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.evaluate(() => document.documentElement.setAttribute("data-theme", "light"));
  await page.screenshot({ path: "test-results/archive-selector-desktop-after.png", fullPage: false });
  const sort = page.getByRole("combobox", { name: "排序方式" });
  await sort.click();
  const dateOption = page.getByRole("option", { name: "时间顺序" });
  await expect(dateOption).toHaveAttribute("aria-selected", "true");
  await page.screenshot({ path: "test-results/archive-sort-dropdown-desktop.png", fullPage: false });
  const charactersOption = page.getByRole("option", { name: "涉及人物最多" });
  await charactersOption.click();
  await expect.poll(() => new URL(page.url()).searchParams.get("recordSort")).toBe("characters");
  await page.getByRole("button", { name: "当前升序，切换为降序" }).click();
  await expect.poll(() => new URL(page.url()).searchParams.get("recordOrder")).toBe("desc");
  await page.getByRole("button", { name: "双列瀑布流布局" }).click();
  await expect.poll(() => new URL(page.url()).searchParams.get("layout")).toBe("grid");
  await page.locator(".archive-sort").screenshot({ path: "test-results/archive-sort-desktop-toolbar.png" });
  await page.setViewportSize({ width: 395, height: 651 });
  await page.evaluate(() => document.documentElement.setAttribute("data-theme", "dark"));
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.locator(".archive-sort").screenshot({ path: "test-results/archive-sort-mobile-toolbar.png" });
  await page.getByRole("button", { name: /打开浏览档案/ }).click();
  const sheet = page.getByRole("dialog", { name: "浏览档案" });
  await expect(sheet).toBeVisible();
  await expect(sheet.getByRole("button", { name: "查看全部正史" })).toBeVisible();
  const sheetBox = await sheet.boundingBox();
  expect((sheetBox?.y ?? 0) + (sheetBox?.height ?? 0)).toBeLessThanOrEqual(651);
  await page.screenshot({ path: "test-results/archive-selector-mobile-after.png", fullPage: false });
  await page.keyboard.press("Escape");
  await expect(sheet).toBeHidden();
  await page.setViewportSize({ width: 667, height: 375 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(667);
  await trigger.click();
  const landscapeBox = await sheet.boundingBox();
  expect((landscapeBox?.y ?? 0) + (landscapeBox?.height ?? 0)).toBeLessThanOrEqual(375);
  await expect(sheet.getByRole("button", { name: "查看全部正史" })).toBeVisible();
});

test("legacy search, random reading and closed online comments are interactive", async ({
  page,
}) => {
  await routeArchive(page).attach;
  await page.goto(baseURL + "/?view=zhengshi");
  await page.getByRole("button", { name: "检索全部史事" }).click();
  const search = page.getByRole("dialog", { name: "史海钩沉" });
  await search.getByRole("searchbox", { name: "搜索史事关键词" }).fill(a.title);
  await expect(
    search.getByRole("link", { name: new RegExp(a.title) }),
  ).toBeVisible();
  await expect(
    search.getByRole("link", { name: new RegExp(b.title) }),
  ).toHaveCount(0);
  await search
    .getByRole("searchbox", { name: "搜索史事关键词" })
    .press("ArrowDown");
  const hit = search.getByRole("link", { name: new RegExp(a.title) });
  await expect(hit).toBeFocused();
  await page.keyboard.press("Enter");
  const searchReader = page.getByRole("dialog", { name: "史事详情" });
  await expect(
    searchReader.getByRole("heading", { name: a.title }),
  ).toBeVisible();
  await searchReader.getByRole("button", { name: "返回" }).click();
  await expect(search).toBeVisible();
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "随机品读" }).click();
  const random = page.getByRole("dialog", { name: "随机品读" });
  await random.getByRole("radio", { name: "年级" }).click();
  await random.getByRole("combobox", { name: "随机品读学期" }).click();
  await page.getByRole("option", { name: "七下" }).click();
  await random.getByRole("button", { name: "摇一签" }).click();
  await expect(random.getByRole("heading", { name: b.title })).toBeVisible();
  await random.getByRole("link", { name: "阅读全文", exact: false }).click();
  const dialogue = page.getByRole("dialog", { name: "史事详情" });
  const notes = dialogue.getByRole("region", { name: "雁过留声" });
  await expect(notes.getByText("在线评论功能尚未开放。")).toBeVisible();
  await expect(notes.getByRole("button", { name: "发布评论" })).toHaveCount(0);
  await page.reload();
  await expect(notes.getByText("在线评论功能尚未开放。")).toBeVisible();
});

test("the search date range is inclusive and excludes invalid calendar dates", async ({
  page,
}) => {
  const invalid = makeRecord(
    7,
    "zhengshi",
    "合成无效日期",
    "八上",
    "2026-02-30",
  );
  await routeArchive(page, {
    select: (type) => (type === "zhengshi" ? [a, b, invalid] : []),
  }).attach;
  await page.goto(baseURL + "/?view=zhengshi");
  await page.getByRole("button", { name: "检索全部史事" }).click();
  const search = page.getByRole("dialog", { name: "史海钩沉" });
  const hits = search.getByRole("list", { name: "搜索结果" }).getByRole("link");
  await search.getByRole("radio", { name: "时间" }).click();
  await search.getByLabel("开始日期").fill("2026-11-20");
  await search.getByLabel("结束日期").fill("2026-11-20");
  await search.getByRole("button", { name: "搜索", exact: true }).click();
  await expect(hits).toHaveCount(1);
  await expect(hits.first()).toContainText(a.title);
  await search.getByLabel("开始日期").fill("2026-11-21");
  await search.getByLabel("结束日期").fill("2026-11-21");
  await search.getByRole("button", { name: "搜索", exact: true }).click();
  await expect(hits).toHaveCount(0);
});

test("closed public comments do not inspect or migrate old storage", async ({
  page,
}) => {
  await page.addInitScript(() => {
    const getItem = Storage.prototype.getItem;
    const setItem = Storage.prototype.setItem;
    const removeItem = Storage.prototype.removeItem;
    const operations: string[] = [];
    Object.defineProperty(window, "__legacyCommentOperations", {
      value: operations,
    });
    Storage.prototype.getItem = function (key) {
      if (key.startsWith("hs_comments")) operations.push("read");
      return getItem.call(this, key);
    };
    Storage.prototype.setItem = function (key, value) {
      if (key.startsWith("hs_comments")) operations.push("write");
      return setItem.call(this, key, value);
    };
    Storage.prototype.removeItem = function (key) {
      if (key.startsWith("hs_comments")) operations.push("delete");
      return removeItem.call(this, key);
    };
  });
  await routeArchive(page).attach;
  await page.goto(baseURL + "/?view=zhengshi&readingRecord=1");
  const notes = page.getByRole("region", { name: "雁过留声" });
  await expect(notes.getByText("在线评论功能尚未开放。")).toBeVisible();
  await expect(
    notes.getByText(/旧版本机评注不会自动读取、上传或删除/),
  ).toBeVisible();
  expect(
    await page.evaluate(
      () =>
        (window as Window & { __legacyCommentOperations: string[] })
          .__legacyCommentOperations,
    ),
  ).toEqual([]);
  await expect(notes.getByLabel("评论内容")).toHaveCount(0);
});

test("search keeps criteria through reading and reopening only until clear or an account switch", async ({
  page,
}) => {
  await page.addInitScript(() => {
    if (!localStorage.getItem("site_token"))
      localStorage.setItem("site_token", "fixture-first");
  });
  await page.route(
    (url) => url.origin !== baseURL,
    (route) => route.abort(),
  );
  const api = routeArchive(page, {
    select: (type, bearer) =>
      type === "zhengshi"
        ? bearer === "Bearer fixture-first"
          ? [a, b, protectedRecord]
          : [a, b]
        : [],
  });
  await api.attach;
  await page.goto(baseURL + "/?view=zhengshi");
  const trigger = page.getByRole("button", { name: "检索全部史事" });
  const search = page.getByRole("dialog", { name: "史海钩沉" });
  const box = search.getByRole("searchbox", { name: "搜索史事关键词" });
  const gradeMode = search.getByRole("radio", { name: "年级", exact: true });
  const grade = search.getByRole("combobox", { name: "筛选学期" });
  const hits = search.getByRole("list", { name: "搜索结果" }).getByRole("link");
  const close = search.getByRole("button", { name: "关闭对话框" });
  const submit = search.getByRole("button", { name: "搜索", exact: true });
  const hint = search.locator(".archive-search-hint");
  await trigger.click();
  await gradeMode.click();
  await close.click();
  await trigger.click();
  await expect(gradeMode).toHaveAttribute("aria-checked", "true");
  await expect.soft(hint).toBeVisible();
  await search.getByRole("button", { name: "重置筛选", exact: true }).click();
  await submit.click();
  await expect(hits).toHaveCount(3);
  await close.click();
  await trigger.click();
  await expect.soft(hits).toHaveCount(3);
  await box.fill("正史");
  await gradeMode.click();
  await grade.click();
  await page.getByRole("option", { name: a.grade }).click();
  await search.getByRole("button", { name: "搜索", exact: true }).click();
  await expect(hits).toHaveCount(1);
  await expect(hits.first()).toContainText(a.title);
  await expect(hits.first().locator("mark")).toHaveText("正史");
  await expect(hits.first()).toContainText("2026年11月20日");
  const readsBeforeReopen = api.seen.length;
  await hits.first().click();
  const reader = page.getByRole("dialog", { name: "史事详情" });
  await expect(reader.getByRole("heading", { name: a.title })).toBeVisible();
  await reader.getByRole("button", { name: "返回" }).click();
  await expect(reader).toHaveCount(0);
  await expect(search).toBeVisible();
  await expect(box).toHaveValue("正史");
  await expect(gradeMode).toHaveAttribute("aria-checked", "true");
  await expect(grade).toContainText(a.grade);
  await expect(hits).toHaveCount(1);
  await expect(hits.first()).toContainText(a.title);
  const isScopedSearch = ({ path, bearer, query }: (typeof api.seen)[number]) =>
    path === "/api/records" &&
    bearer === "Bearer fixture-first" &&
    query.get("type") === "xishi" &&
    query.get("status") === "approved";
  expect(api.seen.slice(0, readsBeforeReopen).some(isScopedSearch)).toBe(true);
  expect(api.seen.slice(readsBeforeReopen).some(isScopedSearch)).toBe(false);
  await search.getByRole("button", { name: "重置筛选", exact: true }).click();
  await expect(box).toHaveValue("正史");
  await box.fill("");
  await search.getByRole("button", { name: "重置筛选", exact: true }).click();
  await search.getByRole("button", { name: "关闭对话框" }).click();
  await expect(search).toHaveCount(0);
  await trigger.click();
  await expect(box).toHaveValue("");
  await expect(gradeMode).toHaveAttribute("aria-checked", "false");
  await expect(hits).toHaveCount(0);
  await box.fill("换号前");
  await expect(
    search.getByRole("link", { name: /换号前可读条目/ }),
  ).toBeVisible();
  await search.getByRole("button", { name: "关闭对话框" }).click();
  await expect(search).toHaveCount(0);
  await page.evaluate(() => {
    const newValue = "fixture-second";
    localStorage.setItem("site_token", newValue);
    window.dispatchEvent(
      new StorageEvent("storage", {
        key: "site_token",
        oldValue: "fixture-first",
        newValue,
        storageArea: localStorage,
      }),
    );
  });
  await expect(page.getByLabel("账户菜单：合成第二账户")).toBeVisible();
  await trigger.click();
  await expect(box).toHaveValue("");
  await expect(search.locator(".archive-search-hint")).toBeVisible();
  await box.fill("换号前");
  await expect(search.getByText("未找到匹配记录")).toBeVisible();
  await expect(
    search.getByRole("link", { name: /换号前可读条目/ }),
  ).toHaveCount(0);
  expect(api.disallowed).toEqual([]);
});

test("revalidation clears public homepage cards on a malformed response and recovers explicitly", async ({ page }) => {
  let changed = false;
  let returned = false;
  const api = routeArchive(page, {
    select: (type) => type === "zhengshi" ? (changed && !returned
      ? [a, { ...b, date: false }]
      : [{ ...a, ...(returned && { title: "重新确认的合成正史" }) }, denied, protectedRecord]) : [],
  });
  await api.attach;
  await page.goto(baseURL + "/");
  await expect(article(page, a.title)).toBeVisible();
  await expect(article(page, denied.title)).toHaveCount(0);
  await expect(article(page, protectedRecord.title)).toHaveCount(0);
  // The accessible sort control also renders an empty alert live region.
  // Select the actual listing error, not the unrelated announcement.
  const listingError = page.getByRole("alert").filter({
    has: page.getByRole("heading", { name: "史事加载失败", exact: true }),
  });
  await expect(listingError).toHaveCount(0);
  changed = true;
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await expect(listingError).toBeVisible();
  await expect(listingError).toContainText("史事加载失败");
  await expect(article(page, a.title)).toHaveCount(0);
  returned = true;
  await listingError.getByRole("button", { name: "重试", exact: true }).click();
  await expect(article(page, "重新确认的合成正史")).toBeVisible();
  await expect(listingError).toHaveCount(0);
  expect(api.seen.every(({ bearer }) => !bearer)).toBe(true);
  expect(api.disallowed).toEqual([]);
});

test("archive back to top preserves people sorting and stays out of open dialogs", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 720 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  const api = routeArchive(page);
  await api.attach;
  const people = Array.from({ length: 20 }, (_, i) => ({ id: i + 1, name: `合成人物${i + 1}` }));
  await page.route("**/api/characters*", route => route.fulfill({ json: people }));
  await page.goto(baseURL + "/?view=characters&sort=alphabet&order=asc");
  const person = page.getByText("合成人物13", { exact: true }).first();
  await expect(person).toBeVisible();
  const url = page.url();
  const top = page.getByRole("button", { name: "返回顶部", exact: true });
  await page.evaluate(() => window.scrollTo(0, 300));
  await expect(top).toBeHidden();
  await page.evaluate(() => window.scrollTo(0, 640));
  await expect(top).toBeVisible();
  await person.click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await expect(
    page
      .getByRole("dialog")
      .getByRole("navigation", { name: "面包屑" })
      .locator('[aria-current="page"]'),
  ).toHaveText("合成人物13");
  await expect(top).toBeHidden();
  await page.keyboard.press("Escape");
  await expect(top).toBeVisible();
  await top.focus();
  await page.keyboard.press("Enter");
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0);
  await expect(page.getByRole("main")).toBeFocused();
  await expect(top).toBeHidden();
  await expect(page).toHaveURL(url);
  expect(api.disallowed).toEqual([]);
});

test("reader progress resets across authorized adjacent entries and return restores list position", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.emulateMedia({ colorScheme: "dark" });
  const longBody = Array.from(
    { length: 90 },
    (_, index) => `第${index + 1}段：这是一段用于浏览器验收的合成正文。`,
  ).join("\n\n");
  const api = routeArchive(page, {
    versions: (id) => [makeVersion(id, "published", longBody)],
  });
  await api.attach;
  await page.goto(baseURL + "/?view=zhengshi&recordOrder=desc");
  await expect(article(page, a.title)).toBeVisible();
  await article(page, a.title).evaluate((element) =>
    element.scrollIntoView({ block: "center" }),
  );
  const listScroll = await page.evaluate(() => window.scrollY);
  await article(page, a.title).click();
  let reader = page.getByRole("dialog", { name: "史事详情" });
  await expect(reader.getByRole("heading", { name: a.title })).toBeVisible();
  await expect(
    reader.getByRole("link", { name: /下一篇.*合成正史乙/ }),
  ).toBeVisible();
  await expect(reader.getByText("已到篇首")).toBeVisible();
  const neighborReads = api.seen.filter(({ path }) =>
    path.startsWith("/api/records/2"),
  );
  // React StrictMode development replay may retry the same aborted request.
  // The production artifact must send exactly one title request per neighbor.
  console.log(
    "READER_NEIGHBOR_REQUESTS",
    JSON.stringify(
      neighborReads.map(({ path, query }) => path + "?" + query.toString()),
    ),
  );
  expect(neighborReads.length).toBeGreaterThanOrEqual(1);
  expect(
    neighborReads.every(
      ({ path, query }) =>
        path === "/api/records/2" && query.get("view") === "reader-title",
    ),
  ).toBe(true);
  if (process.env.REACT_TEST_DEV_SERVER !== "1")
    expect(neighborReads).toHaveLength(1);
  const progress = reader.getByRole("progressbar", { name: "阅读进度" });
  await page.screenshot({
    path: "test-results/uiux-reader-desktop-dark.png",
    fullPage: false,
  });
  await reader.evaluate((dialog) => dialog.scrollTo(0, dialog.scrollHeight));
  await expect
    .poll(async () => Number(await progress.getAttribute("aria-valuenow")))
    .toBeGreaterThan(0);
  await reader.getByRole("link", { name: /下一篇.*合成正史乙/ }).click();
  await expect(reader.getByRole("heading", { name: b.title })).toBeVisible();
  await expect(
    reader.getByRole("link", { name: /上一篇.*合成正史甲/ }),
  ).toBeVisible();
  await expect(reader.getByText("已到篇末")).toBeVisible();
  await expect
    .poll(async () => Number(await progress.getAttribute("aria-valuenow")))
    .toBe(0);
  await reader.getByRole("button", { name: "返回" }).click();
  await expect(reader).toHaveCount(0);
  await expect(page).not.toHaveURL(/readingRecord=/);
  await expect
    .poll(() => page.evaluate(() => window.scrollY))
    .toBeGreaterThanOrEqual(listScroll - 2);
  expect(api.disallowed).toEqual([]);
});

test("neighbor title fails closed when a legacy API returns ordinary record details", async ({
  page,
}) => {
  const api = routeArchive(page);
  await api.attach;
  await page.route(
    (url) =>
      url.origin === baseURL &&
      url.pathname === "/api/records/2" &&
      url.searchParams.get("view") === "reader-title",
    (route) => route.fulfill({ json: b }),
  );
  await page.goto(baseURL + "/?view=zhengshi&recordOrder=desc");
  const response = page.waitForResponse((result) =>
    result.url().endsWith("/api/records/2?view=reader-title"),
  );
  await article(page, a.title).click();
  await response;
  await page.evaluate(
    () =>
      new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      ),
  );
  const nav = page
    .getByRole("dialog", { name: "史事详情" })
    .getByRole("navigation", { name: "连续阅读" });
  await expect(nav.getByText("暂不可访问")).toBeVisible();
  await expect(nav.getByText(b.title, { exact: true })).toHaveCount(0);
});

test("asynchronous reader supplements do not shift continuous reading navigation", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript(() => {
    if (!PerformanceObserver.supportedEntryTypes.includes("layout-shift"))
      return;
    const entries: {
      value: number;
      hadRecentInput: boolean;
      startTime: number;
    }[] = [];
    Object.defineProperty(window, "__readerLayoutShifts", { value: entries });
    const observer = new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        const shift = entry as PerformanceEntry & {
          value: number;
          hadRecentInput: boolean;
        };
        entries.push({
          value: shift.value,
          hadRecentInput: shift.hadRecentInput,
          startTime: shift.startTime,
        });
      }
    });
    observer.observe({ type: "layout-shift", buffered: true });
  });
  let releasePeople!: (items: unknown[]) => void;
  const people = new Promise<unknown[]>((resolve) => {
    releasePeople = resolve;
  });
  const names = Array.from(
    { length: 12 },
    (_, index) => `合成人物${index + 1}`,
  );
  const api = routeArchive(page, {
    versions: (id) => [makeVersion(id, "published", names.join("，"))],
  });
  await api.attach;
  await page.route(
    (url) => url.origin === baseURL && url.pathname === "/api/characters",
    async (route) => route.fulfill({ json: await people }),
  );
  await page.goto(baseURL + "/?view=zhengshi");
  await article(page, a.title).click();
  const reader = page.getByRole("dialog", { name: "史事详情" });
  const nav = reader.getByRole("navigation", { name: "连续阅读" });
  await expect(reader.getByRole("heading", { name: a.title })).toBeVisible();
  await expect(nav).toBeVisible();
  const coordinate = () =>
    nav.evaluate(
      (el) => el.getBoundingClientRect().top + el.closest("dialog")!.scrollTop,
    );
  try {
    await expect(reader.getByText("正在加载人物").first()).toBeVisible();
    // Delay the synthetic response past the recent-input exclusion window; the
    // observer below measures actual browser shift rather than simulated delay.
    const opened = await page.evaluate(() => performance.now());
    await page.waitForFunction(
      (start) => performance.now() - start > 550,
      opened,
    );
    const before = await coordinate();
    const started = await page.evaluate(() => performance.now());
    releasePeople(names.map((name, index) => ({ id: index + 1, name })));
    await expect(
      reader
        .getByRole("region", { name: "本卷相关人物" })
        .getByText(names[11], { exact: true }),
    ).toBeVisible();
    await page.evaluate(
      () =>
        new Promise<void>((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
        ),
    );
    const after = await coordinate();
    const shift = await page.evaluate((start) => {
      const entries = (
        window as Window & {
          __readerLayoutShifts?: {
            value: number;
            hadRecentInput: boolean;
            startTime: number;
          }[];
        }
      ).__readerLayoutShifts;
      return entries
        ? entries
            .filter(
              (entry) => entry.startTime >= start && !entry.hadRecentInput,
            )
            .reduce((sum, entry) => sum + entry.value, 0)
        : null;
    }, started);
    console.log(
      "READER_SUPPLEMENT_NAV_SHIFT",
      JSON.stringify({
        before,
        after,
        delta: after - before,
        observedShift: shift,
      }),
    );
    expect(Math.abs(after - before)).toBeLessThanOrEqual(1);
  } finally {
    releasePeople([]);
  }
});

test("search ranks a matching body excerpt and restores the result list scroll after reading", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.emulateMedia({ colorScheme: "light" });
  const matches = Array.from({ length: 20 }, (_, index) => ({
    ...makeRecord(
      200 + index,
      "zhengshi",
      `合成检索事件 ${index + 1}`,
      "八上",
      `2026-08-${String((index % 28) + 1).padStart(2, "0")}`,
    ),
    content: `开篇无关内容 ${"仍然无关".repeat(20)} 特别命中词第${index + 1}次 后续史事正文。`,
  }));
  const api = routeArchive(page, {
    select: (type) => (type === "zhengshi" ? matches : []),
    detail: (id) => matches.find((row) => row.id === id),
    versions: (id) => [makeVersion(id, "published", "合成检索正文")],
  });
  await api.attach;
  await page.goto(baseURL + "/?view=zhengshi");
  await page.getByRole("button", { name: "检索全部史事" }).click();
  const search = page.getByRole("dialog", { name: "史海钩沉" });
  const input = search.getByRole("searchbox", { name: "搜索史事关键词" });
  await input.fill("特别命中词");
  const results = search.getByRole("list", { name: "搜索结果" });
  await expect(results.getByRole("link")).toHaveCount(20);
  const last = results.getByRole("link").last();
  await expect(last.locator("mark")).toHaveText("特别命中词");
  await expect(last.locator(".archive-hit-preview")).not.toContainText(
    "开篇无关内容",
  );
  await expect(last.locator(".archive-hit-meta")).toContainText("正史");
  await results.evaluate((element) => {
    element.scrollTop = element.scrollHeight;
  });
  const savedScroll = await results.evaluate((element) => element.scrollTop);
  await page.screenshot({
    path: "test-results/uiux-search-desktop-light.png",
    fullPage: false,
  });
  await last.click();
  const reader = page.getByRole("dialog", { name: "史事详情" });
  await expect(
    reader.getByRole("heading", { name: matches.at(-1)!.title }),
  ).toBeVisible();
  await reader.getByRole("button", { name: "返回" }).click();
  await expect(search).toBeVisible();
  await expect(input).toHaveValue("特别命中词");
  await expect
    .poll(() => results.evaluate((element) => element.scrollTop))
    .toBeGreaterThanOrEqual(savedScroll - 2);
  expect(api.disallowed).toEqual([]);
});

test("mobile interface layout, reader hierarchy and navigation across viewport sizes", async ({ page, browserName }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ colorScheme: "dark" });
  const longBody = Array.from(
    { length: 10 },
    (_, index) => `第${index + 1}段：用于移动端详情页视觉对照的合成正文。阅读行距与段落间距应当清晰但紧凑。`,
  ).join("\n\n");
  const api = routeArchive(page, {
    role: "SupervisorGeneral",
    versions: (id) => [makeVersion(id, "published", longBody)],
  });
  await api.attach;
  await page.addInitScript(() => localStorage.setItem("site_token", "fixture-first"));
  await page.goto(baseURL + "/?view=zhengshi");
  await expect(page.getByRole("heading", { name: "15班史记" })).toBeVisible();

  const sort = page.locator("#archive-record-sort");
  await sort.click();
  await expect(sort).toHaveAttribute("aria-expanded", "true");
  await expect(page.getByRole("option", { name: "涉及人物最多" })).toBeVisible();
  await page.screenshot({ path: "test-results/mobile-sort-open-after.png" });
  await page.keyboard.press("Escape");
  await expect(sort).toHaveAttribute("aria-expanded", "false");
  await sort.evaluate((element) => element.blur());

  const searchButton = page.locator(".archive-search-trigger");
  const randomButton = page.locator(".archive-random-trigger");
  for (const width of [320, 375, 390, 430]) {
    await page.setViewportSize({ width, height: 844 });
    const [searchBox, randomBox] = await Promise.all([
      searchButton.boundingBox(),
      randomButton.boundingBox(),
    ]);
    if (!searchBox || !randomBox) throw new Error("archive action buttons are not rendered");
    expect(searchBox.height).toBe(48);
    expect(randomBox.height).toBe(48);
    expect(Math.abs(searchBox.y - randomBox.y)).toBeLessThan(1);
    expect(searchBox.x + searchBox.width).toBeLessThanOrEqual(randomBox.x + 1);
    await page.screenshot({ path: `test-results/mobile-home-${width}-after.png`, fullPage: true });
  }
  const fontFallbackHeights = await page.evaluate(() => {
    const buttons = Array.from(document.querySelectorAll<HTMLElement>(
      ".archive-search-trigger, .archive-random-trigger",
    ));
    const originalFamilies = buttons.map((button) => button.style.fontFamily);
    buttons.forEach((button) => { button.style.fontFamily = "monospace"; });
    const heights = buttons.map((button) => button.getBoundingClientRect().height);
    buttons.forEach((button, index) => { button.style.fontFamily = originalFamilies[index] ?? ""; });
    return heights;
  });
  expect(fontFallbackHeights).toEqual([48, 48]);
  const fontReadyHeights = await page.evaluate(async () => {
    await document.fonts.ready;
    return Array.from(document.querySelectorAll<HTMLElement>(
      ".archive-search-trigger, .archive-random-trigger",
    ), (button) => button.getBoundingClientRect().height);
  });
  expect(fontReadyHeights).toEqual([48, 48]);

  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ colorScheme: "light" });
  await expect.poll(() => page.locator("html").getAttribute("data-theme")).toBe("light");
  await page.screenshot({ path: "test-results/mobile-home-390-light-after.png", fullPage: true });
  await page.emulateMedia({ colorScheme: "dark" });
  await expect.poll(() => page.locator("html").getAttribute("data-theme")).toBe("dark");
  await page.screenshot({ path: "test-results/mobile-home-390-dark-after.png", fullPage: true });

  const typography = await page.locator(".archive-hero h1").evaluate((element) => {
    const style = getComputedStyle(element);
    return {
      fontFamily: style.fontFamily,
      fontVariantNumeric: style.fontVariantNumeric,
    };
  });
  expect(typography.fontVariantNumeric).toContain("lining-nums");
  expect(typography.fontVariantNumeric).not.toContain("oldstyle-nums");
  expect(typography.fontFamily).toContain("Georgia");
  expect(typography.fontFamily).toContain("Noto Serif SC");
  expect(typography.fontFamily).toMatch(/,\s*serif$/i);
  if (browserName === "chromium") {
    const heading = page.locator(".archive-hero h1");
    const originalHeadingText = await heading.textContent();
    if (!originalHeadingText?.startsWith("15")) {
      throw new Error("首页标题没有可单独检查的数字前缀");
    }
    await heading.evaluate((element) => {
      const text = element.textContent ?? "";
      const digitRun = document.createElement("span");
      digitRun.id = "uiux-numeral-font-probe";
      digitRun.textContent = text.slice(0, 2);
      element.replaceChildren(digitRun, document.createTextNode(text.slice(2)));
    });
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("DOM.enable");
    await cdp.send("CSS.enable");
    try {
      await page.evaluate(() => document.fonts.ready);
      const { root } = await cdp.send("DOM.getDocument");
      const { nodeId } = await cdp.send("DOM.querySelector", {
        nodeId: root.nodeId,
        selector: "#uiux-numeral-font-probe",
      });
      const renderedDigits = await cdp.send("CSS.getPlatformFontsForNode", {
        nodeId,
      });
      expect(renderedDigits.fonts.length).toBeGreaterThan(0);
      const platformFonts = renderedDigits.fonts as Array<{
        familyName: string;
        postScriptName: string;
        glyphCount: number;
      }>;
      expect(
        platformFonts.reduce((sum, font) => sum + font.glyphCount, 0),
      ).toBe(2);
      const allowedNumeralFamilies = new Set([
        "Georgia",
        "Noto Serif SC",
        "Liberation Serif",
        "Times New Roman",
        "Times",
      ]);
      const actualNumeralFamilies = platformFonts.map((font) =>
        font.familyName.trim(),
      );
      expect(
        actualNumeralFamilies.every((family) =>
          [...allowedNumeralFamilies].some(
            (allowedFamily) =>
              allowedFamily.toLowerCase() === family.toLowerCase(),
          ),
        ),
        `首页数字必须由项目首选字体或已记录的等效衬线字体绘制；实际字体：${platformFonts
          .map(
            ({ familyName, postScriptName }) =>
              `${familyName} (${postScriptName})`,
          )
          .join(", ")}`,
      ).toBe(true);
    } finally {
      await heading.evaluate((element, text) => {
        element.textContent = text;
      }, originalHeadingText);
      await cdp.detach();
    }
  }

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.emulateMedia({ colorScheme: "light" });
  await expect(page.locator(".site-menu-toggle")).toBeHidden();
  await expect.poll(() => page.locator("html").getAttribute("data-theme")).toBe("light");
  await page.screenshot({ path: "test-results/desktop-home-after.png", fullPage: true });

  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ colorScheme: "dark" });
  await expect.poll(() => page.locator("html").getAttribute("data-theme")).toBe("dark");
  await page.evaluate(() => window.scrollTo(0, Math.min(280, document.documentElement.scrollHeight - window.innerHeight)));
  const scrollBeforeMenu = await page.evaluate(() => window.scrollY);
  const clickMenuButton = async (name: "打开导航菜单" | "关闭导航菜单") => {
    const box = await page.getByRole("button", { name }).boundingBox();
    if (!box) throw new Error(`${name} button is not rendered`);
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  };
  await clickMenuButton("打开导航菜单");
  const mobileNavigation = page.locator("#site-navigation-list");
  await expect(mobileNavigation).toHaveAttribute("data-open", "true");
  await expect(mobileNavigation).toHaveCSS("opacity", "1");
  await expect(mobileNavigation.locator('[aria-current="page"]')).toBeFocused();
  await expect(page.locator(".site-brand")).toBeVisible();
  await expect(page.locator(".site-header__account-area")).toBeVisible();
  await expect(page.getByRole("button", { name: "关闭导航菜单" })).toHaveAttribute("aria-expanded", "true");
  const navigationLayout = await mobileNavigation.evaluate((element) => {
    const rect = element.getBoundingClientRect();
    const style = getComputedStyle(element);
    return { position: style.position, width: rect.width, height: rect.height };
  });
  expect(navigationLayout.position).toBe("fixed");
  expect(navigationLayout.width).toBe(390);
  expect(navigationLayout.height).toBe(844 - 59);
  await expect.poll(() => page.locator("body").evaluate((element) => getComputedStyle(element).position)).toBe("fixed");
  await page.screenshot({ path: "test-results/mobile-navigation-after.png" });
  await page.keyboard.press("Shift+Tab");
  await expect(page.locator(".site-brand")).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(mobileNavigation.locator('[aria-current="page"]')).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await page.keyboard.press("Shift+Tab");
  await expect(page.getByRole("button", { name: "关闭导航菜单" })).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(page.locator(".site-brand")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("button", { name: "打开导航菜单" })).toHaveAttribute("aria-expanded", "false");
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(scrollBeforeMenu);

  await clickMenuButton("打开导航菜单");
  await clickMenuButton("关闭导航菜单");
  await expect(page.getByRole("button", { name: "打开导航菜单" })).toHaveAttribute("aria-expanded", "false");
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(scrollBeforeMenu);
  await clickMenuButton("打开导航菜单");
  await mobileNavigation
    .getByRole("link", { name: "指南", exact: true })
    .click();
  await expect(page.getByRole("button", { name: "打开导航菜单" })).toHaveAttribute("aria-expanded", "false");
  await expect(page).toHaveURL(baseURL + "/guide");
  await page.goto(baseURL + "/?view=zhengshi");
  await expect(page.getByRole("heading", { name: "15班史记" })).toBeVisible();

  await article(page, a.title).click();
  const reader = page.getByRole("dialog", { name: "史事详情" });
  await expect(reader.getByRole("heading", { name: a.title })).toBeVisible();
  await expect(reader.getByRole("region", { name: "雁过留声" })).toBeVisible();
  await expect(reader.locator(".archive-versions")).toHaveCount(0);
  const headingOrder = await reader.evaluate((element) => {
    const title = element.querySelector(".archive-reader-article h3")!;
    const metadata = element.querySelector(".archive-reader-meta")!;
    const edit = element.querySelector(".archive-reader-edit-entry")!;
    const follows = (first: Element, next: Element) => Boolean(first.compareDocumentPosition(next) & Node.DOCUMENT_POSITION_FOLLOWING);
    return follows(title, metadata) && follows(metadata, edit);
  });
  expect(headingOrder).toBe(true);
  await expect(reader.locator(".archive-reader-edit-entry")).toBeVisible();
  await expect(reader.getByText("2026年11月20日")).toBeVisible();
  await expect(reader.locator(".archive-text br")).toHaveCount(18);
  const paragraphSpacing = await reader.locator(".archive-text").evaluate((element) => {
    const textNodes = Array.from(element.childNodes).filter(
      (child) =>
        child.nodeType === Node.TEXT_NODE && !!child.textContent?.trim(),
    );
    const rectsFor = (node: ChildNode | undefined) => {
      if (!node) return [];
      const range = document.createRange();
      range.selectNodeContents(node);
      return Array.from(range.getClientRects());
    };
    const style = getComputedStyle(element);
    const lineHeight = Number.parseFloat(style.lineHeight);
    const fontSize = Number.parseFloat(style.fontSize);
    const firstParagraph = rectsFor(textNodes[0]);
    const secondParagraph = rectsFor(textNodes[1]);
    const paragraphStep =
      firstParagraph.length && secondParagraph.length
        ? secondParagraph[0]!.top - firstParagraph.at(-1)!.top
        : Number.NaN;
    return {
      lineHeightRatio: lineHeight / fontSize,
      paragraphStepInLines: paragraphStep / lineHeight,
    };
  });
  expect(paragraphSpacing.lineHeightRatio).toBeCloseTo(1.72, 2);
  expect(paragraphSpacing.paragraphStepInLines).toBeCloseTo(2, 1);
  const editTarget = reader.locator(".archive-reader-edit-entry a");
  const editTargetGeometry = await editTarget.evaluate(
    (element: HTMLElement) => ({
      height: element.getBoundingClientRect().height,
      layoutHeight: element.offsetHeight,
      minHeight: Number.parseFloat(getComputedStyle(element).minHeight),
    }),
  );
  // Measure in the page's CSS coordinate space, without Playwright's
  // viewport-coordinate subtraction rounding 44px to 43.999992px.
  expect(editTargetGeometry.height).toBeGreaterThanOrEqual(44);
  expect(editTargetGeometry.layoutHeight).toBeGreaterThanOrEqual(44);
  expect(editTargetGeometry.minHeight).toBeGreaterThanOrEqual(44);
  await page.screenshot({ path: "test-results/mobile-reader-top-after.png" });
  await reader.evaluate((element) => { element.scrollTop = element.scrollHeight; });
  await page.screenshot({ path: "test-results/mobile-reader-bottom-after.png" });
  await reader.getByRole("button", { name: "返回" }).click();
  expect(api.disallowed).toEqual([]);
});

test("shared Radix selectors toggle, dismiss and keep expanded state in sync", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const api = routeArchive(page);
  await api.attach;
  await page.goto(baseURL + "/?view=zhengshi");
  const sort = page.locator("#archive-record-sort");
  await expect(sort).toBeVisible();
  await sort.click();
  await expect(sort).toHaveAttribute("aria-expanded", "true");
  await expect(page.getByRole("option", { name: "涉及人物最多" })).toBeVisible();
  await sort.click();
  await expect(sort).toHaveAttribute("aria-expanded", "false");

  await sort.click();
  const heading = await page.locator(".archive-home h1").boundingBox();
  if (!heading) throw new Error("archive heading is not rendered");
  await page.mouse.click(heading.x + heading.width / 2, heading.y + heading.height / 2);
  await expect(sort).toHaveAttribute("aria-expanded", "false");

  await sort.click();
  await page.keyboard.press("Escape");
  await expect(sort).toHaveAttribute("aria-expanded", "false");

  await sort.click();
  await page.getByRole("option", { name: "涉及人物最多" }).click();
  await expect(sort).toHaveAttribute("aria-expanded", "false");
  await expect(sort).toContainText("涉及人物最多");

  await sort.focus();
  await page.keyboard.press("Enter");
  await expect(sort).toHaveAttribute("aria-expanded", "true");
  await page.keyboard.press("End");
  await expect(page.getByRole("option", { name: "字数最多" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(sort).toHaveAttribute("aria-expanded", "false");
  await expect(sort).toContainText("字数最多");
  expect(api.disallowed).toEqual([]);
});

test("移动导航安全区、触屏开合与路由滚动恢复（Chromium/WebKit）", async ({ browser, browserName }) => {
  test.skip(browserName === "firefox", "此项覆盖 Chromium/WebKit 的移动触屏行为");
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
    colorScheme: "dark",
  });
  try {
    const page = await context.newPage();
    const api = routeArchive(page, { role: "SupervisorGeneral" });
    await api.attach;
    await page.addInitScript(() => {
      localStorage.setItem("site_token", "fixture-first");
      document.addEventListener("pointerdown", (event) => {
        document.documentElement.dataset.lastPointerType = (event as PointerEvent).pointerType;
      }, true);
    });
    await page.goto(baseURL);
    await expect(page.getByRole("heading", { name: "15班史记" })).toBeVisible();
    await page.addStyleTag({ content: "html { min-height: 1800px !important; }" });
    const tap = async (locator: import("@playwright/test").Locator) => {
      const box = await locator.boundingBox();
      if (!box) throw new Error("触屏目标未渲染");
      await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
    };

    await page.evaluate(() => window.scrollTo(0, 260));
    const initialScroll = await page.evaluate(() => window.scrollY);
    const open = page.getByRole("button", { name: "打开导航菜单" });
    await tap(open);
    const navigation = page.getByRole("navigation", { name: "班史辅助导航" });
    await expect(page.locator("html")).toHaveAttribute("data-last-pointer-type", "touch");
    await expect(navigation).toHaveAttribute("data-open", "true");
    await expect.poll(() => page.locator("body").evaluate((element) => getComputedStyle(element).position)).toBe("fixed");
    const viewportFit = await navigation.evaluate((element) => ({
      rect: element.getBoundingClientRect().toJSON(),
      paddingTop: getComputedStyle(element).paddingTop,
      paddingBottom: getComputedStyle(element).paddingBottom,
      headerBottom: document
        .querySelector(".site-header__inner")!
        .getBoundingClientRect().bottom,
      firstTitleTop: element
        .querySelector(".site-navigation__index-label")!
        .getBoundingClientRect().top,
      visualHeight: window.visualViewport?.height ?? window.innerHeight,
    }));
    expect(
      Math.abs(viewportFit.rect.y - viewportFit.headerBottom),
    ).toBeLessThanOrEqual(1);
    expect(
      Math.abs(
        viewportFit.rect.height -
          (viewportFit.visualHeight - viewportFit.headerBottom),
      ),
    ).toBeLessThanOrEqual(1);
    expect(parseFloat(viewportFit.paddingTop)).toBeGreaterThanOrEqual(24);
    expect(parseFloat(viewportFit.paddingBottom)).toBeGreaterThanOrEqual(24);
    expect(
      Math.abs(
        viewportFit.firstTitleTop -
          viewportFit.rect.y -
          parseFloat(viewportFit.paddingTop),
      ),
    ).toBeLessThanOrEqual(1);

    await tap(page.getByRole("button", { name: "关闭导航菜单" }));
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(initialScroll);
    for (const y of [90, 140, 190]) {
      await page.evaluate((nextY) => window.scrollTo(0, nextY), y);
      await tap(page.getByRole("button", { name: "打开导航菜单" }));
      await tap(page.getByRole("button", { name: "关闭导航菜单" }));
      // A later scroll must not be overwritten by a delayed menu restoration.
      await page.evaluate((nextY) => window.scrollTo(0, nextY + 11), y);
      await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(y + 11);
    }

    await page.evaluate(() => window.scrollTo(0, 280));
    await tap(page.getByRole("button", { name: "打开导航菜单" }));
    await tap(page.locator(".account-menu > summary"));
    await tap(page.getByRole("link", { name: "账户设置" }));
    await expect(page).toHaveURL(/\/account$/);
    await expect(page.getByRole("button", { name: "打开导航菜单" })).toHaveAttribute("aria-expanded", "false");
    await expect(page.locator(".main-content")).not.toHaveAttribute("inert", "");
    await expect.poll(() => page.locator("body").evaluate((element) => getComputedStyle(element).position)).not.toBe("fixed");
    await page.evaluate(() => window.scrollTo(0, 43));
    await page.evaluate(() => new Promise<void>((resolve) => {
      requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
    }));
    expect(await page.evaluate(() => window.scrollY)).toBe(43);
  } finally {
    await context.close();
  }
});

for (const [width, theme] of [
  [390, "light"],
  [390, "dark"],
  [1440, "light"],
  [1440, "dark"],
] as const) {
  test(`reader annotations preserve editorial hierarchy and version focus ${width} ${theme}`, async ({
    page,
  }, testInfo) => {
    await page.setViewportSize({ width, height: 900 });
    await page.emulateMedia({ colorScheme: theme });
    const fixture = routeArchive(page, {
      versions: (id) => [
        {
          ...makeVersion(id, "published", "合成正文。\n合成第二段。", 1),
          id: 41,
          name: "原文",
          commentary: "合成史评第一段。\n合成史评第二段。",
          notes: null,
        },
        {
          ...makeVersion(id, "published", "合成其他版本。", 0),
          id: 42,
          name: "修订版",
          commentary: null,
          notes: "合成注释甲, 合成注释乙",
        },
        {
          ...makeVersion(id, "draft", "不得公开", 0),
          id: 43,
          name: "不公开版本",
          commentary: "不得公开史评",
        },
      ],
    });
    await fixture.attach;
    await page.goto(baseURL + "/?view=zhengshi&readingRecord=1");
    const reader = page.getByRole("dialog", { name: "史事详情" });
    await expect(
      reader.getByRole("heading", { name: a.title, exact: true }),
    ).toBeVisible({ timeout: 15_000 });
    const panel = reader.getByRole("tabpanel");
    const commentary = reader.getByRole("region", { name: "史评" });
    const notes = reader.getByRole("region", { name: "史官注释" });
    await expect(
      commentary.getByRole("heading", { name: "史评", level: 4 }),
    ).toBeVisible();
    await expect(notes.getByText("暂无注释。")).toBeVisible();
    await expect(
      notes.getByRole("heading", { name: "史官注释", level: 4 }),
    ).toBeVisible();
    await expect(reader.getByText("不得公开史评")).toHaveCount(0);
    const boxes = await panel.evaluate((node) => {
      const main = node.querySelector<HTMLElement>(
        ".archive-reader-article > .archive-text",
      )!;
      const sections = [
        ...node.querySelectorAll<HTMLElement>(".archive-reader-annotation"),
      ];
      const columns = sections.map((section) => {
        const heading = section.querySelector<HTMLElement>("h4")!;
        const body = section.querySelector<HTMLElement>(
          ":scope > p, :scope > .archive-text",
        )!;
        const rect = section.getBoundingClientRect();
        const style = getComputedStyle(section);
        const headingStyle = getComputedStyle(heading);
        return {
          left: rect.left,
          right: rect.right,
          top: rect.top,
          bottom: rect.bottom,
          titleLeft: heading.getBoundingClientRect().left,
          bodyLeft: body.getBoundingClientRect().left,
          titleColor: headingStyle.color,
          titleSize: Number.parseFloat(headingStyle.fontSize),
          titleWeight: Number(headingStyle.fontWeight),
          borderLeft: style.borderLeftWidth,
          borderTop: style.borderTopWidth,
          shadow: style.boxShadow,
          icons: heading.querySelectorAll("svg").length,
        };
      });
      return {
        mainLeft: main.getBoundingClientRect().left,
        mainRight: main.getBoundingClientRect().right,
        panelTabIndex: node.getAttribute("tabindex"),
        columns,
        scrollWidth: main.scrollWidth,
        clientWidth: main.clientWidth,
      };
    });
    expect(boxes.panelTabIndex).toBe("0");
    expect(boxes.columns).toHaveLength(2);
    const [first, second] = boxes.columns;
    expect(first).toBeDefined();
    expect(second).toBeDefined();
    for (const column of boxes.columns) {
      expect(Math.abs(column.left - boxes.mainLeft)).toBeLessThanOrEqual(0.5);
      expect(Math.abs(column.right - boxes.mainRight)).toBeLessThanOrEqual(0.5);
      expect(Math.abs(column.titleLeft - column.bodyLeft)).toBeLessThanOrEqual(
        0.5,
      );
      expect(column.borderLeft).toBe("0px");
      expect(column.shadow).toBe("none");
      expect(column.icons).toBe(0);
    }
    expect(first!.titleSize).toBeGreaterThan(second!.titleSize);
    expect(first!.titleWeight).toBeGreaterThan(second!.titleWeight);
    expect(first!.titleColor).toBe(second!.titleColor);
    expect(second!.borderTop).toBe("1px");
    expect(second!.top).toBeGreaterThanOrEqual(first!.bottom - 0.5);
    expect(boxes.scrollWidth).toBeLessThanOrEqual(boxes.clientWidth);
    await panel
      .locator(".archive-reader-annotations")
      .screenshot({ path: testInfo.outputPath("annotations.png") });

    await panel.focus();
    await expect(panel).toBeFocused();
    expect(
      await panel.evaluate((node) => getComputedStyle(node).outlineStyle),
    ).not.toBe("none");
    await reader.getByRole("tab", { name: "原文" }).focus();
    await page.keyboard.press("ArrowRight");
    await expect(reader.getByRole("tab", { name: "修订版" })).toBeFocused();
    await expect(reader.getByRole("tab", { name: "修订版" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    await expect(commentary).toHaveCount(0);
    await expect(notes.getByText(/合成注释甲/)).toBeVisible();
    await expect(notes.getByText(/合成注释乙/)).toBeVisible();
    await expect(reader.getByText("暂无注释。")).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(reader).toHaveCount(0);
    expect(fixture.disallowed).toEqual([]);
  });
}

for (const scenario of [
  { width: 1440, height: 900, theme: "dark" },
  { width: 390, height: 844, theme: "light" },
] as const) {
  test(`all archive headings and content share the catalogue grid (${scenario.width})`, async ({
    page,
  }) => {
    test.setTimeout(90_000);
    await page.setViewportSize({
      width: scenario.width,
      height: scenario.height,
    });
    await page.emulateMedia({ colorScheme: scenario.theme });
    const api = routeArchive(page);
    await api.attach;
    for (const [view, label] of [
      ["grade", "正史"],
      ["zhengshi", "正史"],
      ["waishi", "外史"],
      ["xishi", "戏史"],
      ["latest", "最新"],
      ["biographies", "列传"],
      ["committee", "委员会史"],
      ["timeline", "大事年表"],
      ["topics", "专题史"],
      ["characters", "相关人物"],
      ["stats", "班史统计"],
    ]) {
      await page.goto(`${baseURL}/?view=${view}`, {
        waitUntil: "domcontentloaded",
      });
      const heading = page.locator(
        ".archive-browser > .archive-section-heading",
      );
      await expect(heading).toHaveText(label);
      await expect(page.locator(".archive-catalog")).toBeVisible();
      if (view === "characters")
        await expect(
          page.getByRole("group", { name: "人物排序" }),
        ).toBeVisible();
      if (view === "stats")
        await expect(
          page.getByRole("region", { name: "班史统计" }),
        ).toBeVisible();
      const m = await page.evaluate(() => {
        const rect = (selector: string) => {
          const el = document.querySelector(selector);
          const r = el?.getBoundingClientRect();
          return r ? { left: r.left, right: r.right } : null;
        };
        return {
          catalog: rect(".archive-catalog"),
          body: rect(".archive-browser"),
          heading: rect(".archive-section-heading"),
          people: rect(".archive-browser .archive-sort"),
          stats: rect(".archive-stats"),
          overflow: document.documentElement.scrollWidth > innerWidth,
        };
      });
      for (const box of [m.body, m.heading, m.people, m.stats].filter(
        Boolean,
      )) {
        expect(Math.abs(box!.left - m.catalog!.left)).toBeLessThan(1);
        expect(Math.abs(box!.right - m.catalog!.right)).toBeLessThan(1);
      }
      expect(m.overflow).toBe(false);
      await expect(
        page.locator(".archive-browser > .archive-section-heading"),
      ).toHaveCount(1);
    }
    expect(api.disallowed).toEqual([]);
  });
}

for (const theme of ["light", "dark"] as const) {
  test(`archive preview is a fitting excerpt at tablet width (${theme})`, async ({
    page,
  }) => {
    const body = "这是虚构的班史阅读正文，不对应任何真实人物或事件。".repeat(
      16,
    );
    const record = {
      ...makeRecord(301, "zhengshi", "合成视觉样本"),
      content: body,
    };
    const api = routeArchive(page, {
      select: () => [record],
      detail: () => record,
      versions: (id) => [makeVersion(id, "published", body)],
    });
    await api.attach;
    await page.setViewportSize({ width: 768, height: 900 });
    await page.emulateMedia({ colorScheme: theme, reducedMotion: "reduce" });
    await page.goto(baseURL + "/?view=zhengshi&layout=list");
    const preview = page.locator(".archive-preview");
    await expect(preview).toHaveText(/…$/u);
    const fits = () =>
      preview.evaluate(
        (element) =>
          element.scrollHeight <= element.clientHeight + 1 &&
          element.scrollWidth <= element.clientWidth + 1,
      );
    await expect.poll(fits).toBe(true);
    const excerpt = (await preview.textContent())!;
    expect(body.startsWith(excerpt.slice(0, -1))).toBe(true);
    expect(excerpt.length).toBeLessThan(body.length);
    await page.setViewportSize({ width: 1440, height: 900 });
    await expect(preview).toHaveText(body);
    await expect.poll(fits).toBe(true);
    await page.setViewportSize({ width: 768, height: 900 });
    await expect(preview).toHaveText(/…$/u);
    await expect.poll(fits).toBe(true);
    await page.getByRole("link", { name: `${record.title}：阅读全文` }).click();
    const reader = page.getByRole("dialog", { name: "史事详情" });
    await expect(reader.getByText(body, { exact: true })).toBeVisible();
  });
}

test("public archive can render while identity restores without sending cookies or using private rows", async ({
  page,
  context,
}) => {
  await context.addCookies([
    { name: "synthetic_existing_session", value: "fixture-only", url: baseURL },
  ]);
  await page.addInitScript(() =>
    localStorage.setItem("site_token", "fixture-first"),
  );
  const api = routeArchive(page, {
    select: (type, bearer) =>
      type === "zhengshi"
        ? bearer === "Bearer fixture-first"
          ? [a, protectedRecord]
          : [a, protectedRecord, denied]
        : [],
  });
  await api.attach;
  let releaseIdentity!: () => void;
  const identityGate = new Promise<void>((resolve) => {
    releaseIdentity = resolve;
  });
  let identityRequested = false;
  const anonymousReads: { cookie: boolean; bearer: boolean }[] = [];
  await page.route("**/api/auth/me", async (route) => {
    identityRequested = true;
    await identityGate;
    await route.fulfill({
      json: {
        id: 31,
        username: "合成初始账户",
        role: "Reviewer",
        accessLevel: 2,
        rosterVerified: false,
      },
    });
  });
  await page.route(
    (url) => url.origin === baseURL && url.pathname === "/api/records",
    async (route) => {
      const headers = await route.request().allHeaders();
      anonymousReads.push({
        cookie: !!headers.cookie,
        bearer: !!headers.authorization,
      });
      await route.fallback();
    },
  );
  try {
    await page.goto(baseURL + "/?view=zhengshi");
    await expect.poll(() => identityRequested).toBe(true);
    await expect(article(page, a.title)).toBeVisible();
    await expect(article(page, protectedRecord.title)).toHaveCount(0);
    await expect(article(page, denied.title)).toHaveCount(0);
    expect(anonymousReads).toEqual([{ cookie: false, bearer: false }]);
  } finally {
    releaseIdentity();
  }
  await expect(article(page, protectedRecord.title)).toBeVisible();
  await expect(article(page, denied.title)).toHaveCount(0);
  expect(anonymousReads.some((entry) => entry.bearer)).toBe(true);
});

test("opening an archive reader starts the chosen record read before its larger UI module arrives", async ({
  page,
}) => {
  const api = routeArchive(page);
  await api.attach;
  let releaseReader!: () => void;
  const readerGate = new Promise<void>((resolve) => {
    releaseReader = resolve;
  });
  let readerCodeRequested = false;
  await page.route(
    (url) => /\/ArchiveReader(?:-[^/]+\.js|\.tsx)$/.test(url.pathname),
    async (route) => {
      readerCodeRequested = true;
      await readerGate;
      await route.continue();
    },
  );
  try {
    await page.goto(baseURL + "/?view=zhengshi");
    await expect(article(page, a.title)).toBeVisible();
    expect(api.seen.some(({ path }) => path === "/api/records/1")).toBe(false);
    await article(page, a.title).click();
    await expect.poll(() => readerCodeRequested).toBe(true);
    await expect
      .poll(() =>
        api.seen.some(
          ({ path, query }) =>
            path === "/api/records/1" && query.get("view") === "reader",
        ),
      )
      .toBe(true);
    expect(
      api.seen.some(({ path }) => path === "/api/records/1/versions"),
    ).toBe(false);
  } finally {
    releaseReader();
  }
  await expect(page.getByRole("dialog", { name: "史事详情" })).toBeVisible();
  await expect(page.getByText("合成已发布原文")).toBeVisible();
});

test("cold home fallback keeps the functional footer below the viewport until the page arrives", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const api = routeArchive(page);
  await api.attach;
  let releaseHome!: () => void;
  const homeGate = new Promise<void>((resolve) => {
    releaseHome = resolve;
  });
  let homeCodeRequested = false;
  await page.route(
    (url) => /\/ArchiveHome(?:-[^/]+\.js|\.tsx)$/.test(url.pathname),
    async (route) => {
      homeCodeRequested = true;
      await homeGate;
      await route.continue();
    },
  );
  try {
    await page.goto(baseURL + "/", { waitUntil: "domcontentloaded" });
    await expect.poll(() => homeCodeRequested).toBe(true);
    const footer = page.locator(".site-footer--functional");
    await expect(footer).toBeVisible();
    expect((await footer.boundingBox())!.y).toBeGreaterThanOrEqual(900);
  } finally {
    releaseHome();
  }
  await expect(
    page.getByRole("heading", { name: "15班史记", level: 1 }),
  ).toBeVisible();
});

test("known public semester views request only that grade and retire earlier results", async ({
  page,
}) => {
  const api = routeArchive(page, { term: "八上" });
  await api.attach;
  let release!: () => void;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  let gradeRequested = false;
  await page.route(
    (url) =>
      url.origin === baseURL &&
      url.pathname === "/api/records" &&
      url.searchParams.get("grade") === "七下",
    async (route) => {
      gradeRequested = true;
      await held;
      await route.fallback();
    },
  );
  await page.goto(baseURL + "/");
  await expect(article(page, a.title)).toBeVisible();
  expect(
    api.seen
      .filter(({ path }) => path === "/api/records")
      .every(({ query }) => !query.has("grade")),
  ).toBe(true);
  try {
    await page
      .getByRole("group", { name: "选择学期" })
      .getByRole("link", { name: "七下", exact: true })
      .click();
    await expect.poll(() => gradeRequested).toBe(true);
    await expect(article(page, a.title)).toHaveCount(0);
    await expect(article(page, b.title)).toHaveCount(0);
  } finally {
    release();
  }
  await expect(article(page, b.title)).toBeVisible();
  await expect(article(page, a.title)).toHaveCount(0);
  await expect(article(page, denied.title)).toHaveCount(0);
  expect(
    api.seen.some(
      ({ path, query }) =>
        path === "/api/records" && query.get("grade") === "七下",
    ),
  ).toBe(true);
  await page
    .getByRole("group", { name: "选择学期" })
    .getByRole("link", { name: "八上", exact: true })
    .click();
  await expect(article(page, a.title)).toBeVisible();
  await expect(article(page, b.title)).toHaveCount(0);
  expect(
    api.seen.some(
      ({ path, query }) =>
        path === "/api/records" && query.get("grade") === "八上",
    ),
  ).toBe(true);
  const before = api.seen.length;
  await page.getByRole("link", { name: "最新", exact: true }).click();
  await expect(article(page, b.title)).toBeVisible();
  expect(
    api.seen
      .slice(before)
      .some(
        ({ path, query }) => path === "/api/records" && !query.has("grade"),
      ),
  ).toBe(true);
});

test("guest automatic revalidation keeps the same listing, merges events and retries a transient failure", async ({
  page,
}) => {
  const api = routeArchive(page, {
    select: (type) => (type === "zhengshi" ? [a, b] : []),
  });
  await api.attach;
  let refresh = false;
  let listReads = 0;
  let retrySuccess = false;
  let finishRefresh!: () => void;
  const pending = new Promise<void>((resolve) => {
    finishRefresh = resolve;
  });
  await page.route(
    "**/api/records?type=zhengshi&status=approved",
    async (route) => {
      listReads++;
      if (!refresh) return route.fulfill({ json: [a, b] });
      if (retrySuccess)
        return route.fulfill({ json: [{ ...b, title: "核对后的合成正史乙" }] });
      await pending;
      return route.fulfill({ status: 503, json: { error: "暂时无法读取" } });
    },
  );
  await page.goto(baseURL + "/?view=zhengshi");
  const first = article(page, a.title);
  await expect(first).toBeVisible();
  await first.focus();
  const before = await page.evaluate(() => window.scrollY);
  const initialReads = listReads;
  refresh = true;
  await page.evaluate(async () => {
    document.dispatchEvent(new Event("visibilitychange"));
    await new Promise((resolve) => setTimeout(resolve, 50));
    window.dispatchEvent(new Event("online"));
  });
  await expect.poll(() => listReads).toBe(initialReads + 1);
  await expect(first).toBeVisible();
  await expect(first).toBeFocused();
  expect(await page.evaluate(() => window.scrollY)).toBe(before);
  finishRefresh();
  const notice = page.getByText("更新失败，仍显示上次读取的内容。", {
    exact: false,
  });
  await expect(notice).toBeVisible();
  await expect(first).toBeVisible();
  retrySuccess = true;
  await notice.getByRole("button", { name: "重试", exact: true }).click();
  await expect(article(page, "核对后的合成正史乙")).toBeVisible();
  await expect(first).toHaveCount(0);
  await expect(notice).toHaveCount(0);
});

test("default semester configuration errors never masquerade as 八上 and allow retry", async ({
  page,
}) => {
  const api = routeArchive(page, {
    select: (type) => (type === "zhengshi" ? [a, b] : []),
  });
  await api.attach;
  let available = false;
  await page.route("**/api/config/public", (route) =>
    route.fulfill(
      available
        ? { json: { defaultGrade: "七下" } }
        : { status: 503, json: { error: "暂时无法读取默认学期，请稍后重试" } },
    ),
  );
  await page.goto(baseURL + "/");
  const failure = page.getByRole("alert").filter({
    has: page.getByRole("heading", { name: "默认学期读取失败", exact: true }),
  });
  await expect(failure).toBeVisible();
  await expect(page.getByText("八上卷", { exact: true })).toHaveCount(0);
  await expect(article(page, a.title)).toHaveCount(0);
  available = true;
  await failure.getByRole("button", { name: "重试", exact: true }).click();
  await expect(article(page, b.title)).toBeVisible();
  await expect(page.getByText("七下卷", { exact: true }).first()).toBeVisible();
  await expect(failure).toHaveCount(0);
});
