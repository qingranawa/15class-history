import { expect, test, type Page } from "@playwright/test";

const baseURL = process.env.REACT_TEST_DEV_SERVER === "1" ? "http://127.0.0.1:4174" : "http://127.0.0.1:4173";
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
  listStatus?: (type: Type) => number;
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
          id: bearer.endsWith("first") ? 31 : 32, username: bearer.endsWith("first") ? "合成初始账户" : "合成第二账户",
          role: "Reviewer", accessLevel: bearer.endsWith("first") ? 2 : 0, rosterVerified: false,
        });
      case "/api/auth/revoke-session": return respond({ revoked: true });
      case "/api/config/public": return respond({ defaultGrade: options.term ?? "八上" });
      case "/api/commemorations/today": return respond([]);
      case "/api/characters": return respond([{ id: 72, name: "松鼠", nicknames: ["小松"] }]);
      case "/api/records": {
        const type = url.searchParams.get("type") as Type;
        if (!["zhengshi", "waishi", "xishi"].includes(type) || url.searchParams.get("status") !== "approved") {
          disallowed.push(url.pathname);
          return respond({ error: "invalid test request" }, 400);
        }
        const status = options.listStatus?.(type) ?? 200;
        if (status !== 200) return respond({ error: "unavailable" }, status);
        const fallback = type === "zhengshi" ? [a, b, denied] : type === "waishi" ? [history] : [drama];
        return respond(await (options.select?.(type, bearer) ?? fallback));
      }
      default: {
        const record = /^\/api\/records\/(\d+)(\/versions|\/relations)?$/.exec(url.pathname);
        if (!record) {
          disallowed.push(url.pathname);
          return route.abort();
        }
        const id = Number(record[1]);
        if (record[2] === "/relations") return respond([]);
        if (record[2] === "/versions") {
          const versions = options.versions?.(id) ?? [makeVersion(id)];
          return respond(versions.map((item, index) => ({
            id: id * 10 + index + 1, name: "原文",
            access_level: id === protectedRecord.id ? protectedRecord.access_level : 0,
            ...(item as object),
          })));
        }
        const body = options.detail?.(id) ?? [a, b, history, drama, denied, protectedRecord].find((row) => row.id === id);
        return body ? respond(body) : respond({ error: "不存在" }, 404);
      }
    }
  });
  return { attach, seen, disallowed };
}
const article = (page: Page, title: string) => page.getByRole("link", { name: `${title}：阅读全文`, exact: true });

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
  await categories.getByRole("link", { name: "八上" }).click();
  await expect(page).toHaveURL(/view=grade.*grade=/);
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

test("latest selects ten dated entries of regular history and records controls keep old URL keys", async ({ page }) => {
  const dated: (Omit<ReturnType<typeof makeRecord>, "related_character_ids"> & { related_character_ids: string | null })[] = Array.from({ length: 12 }, (_, i) => makeRecord(81 + i, "zhengshi", `合成史事 ${i + 1}`, "七上", `2026-11-${String(i + 1).padStart(2, "0")}`));
  dated[0]!.content = "小松";
  dated[1]!.related_character_ids = "[72]";
  const api = routeArchive(page, {
    select: (type) => type === "zhengshi" ? [...dated, makeRecord(100, "zhengshi", "无日期", "七上", ""), denied] : [history, drama],
  });
  await api.attach;
  await page.goto(baseURL + "/history/index.html?view=latest&source=fixture");
  await expect(page).toHaveURL(/\/\?view=latest/);
  const links = page.getByRole("link", { name: "阅读全文", exact: false });
  await expect(links).toHaveCount(10);
  await expect(links.first()).toHaveAccessibleName("合成史事 12：阅读全文");
  await expect(links.last()).toHaveAccessibleName("合成史事 3：阅读全文");
  expect(api.seen.filter((r) => r.path === "/api/records").every((r) => r.query.get("type") === "zhengshi")).toBe(true);
  await page.getByRole("link", { name: "正史", exact: true }).click();
  await expect(links).toHaveCount(13);
  await page.getByLabel("排序：").selectOption("characters");
  await page.getByRole("button", { name: "升序", exact: false }).click();
  await expect(links.first()).toHaveAccessibleName("合成史事 1：阅读全文");
  const query = new URL(page.url()).searchParams;
  expect(query.get("recordSort")).toBe("characters");
  expect(query.get("recordOrder")).toBe("desc");
  expect(query.get("source")).toBe("fixture");
  await page.getByRole("button", { name: "双排", exact: false }).click();
  await expect(page).toHaveURL(/layout=grid/);
  const layout = page.locator(".archive-records");
  await expect(layout).toHaveCSS("display", "grid");
  expect((await layout.evaluate((element) => getComputedStyle(element).gridTemplateColumns)).split(" ")).toHaveLength(2);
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
  await article(page, a.title).click();
  const reader = page.getByRole("dialog", { name: "史事详情" });
  await expect(reader).toBeVisible();
  await expect(reader.getByRole("heading", { name: a.title })).toBeVisible();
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
  await expect(page).not.toHaveURL(/readingRecord=/);
  await page.goForward();
  await expect(reader.getByRole("heading", { name: a.title })).toBeVisible();
  await page.goBack();
  await expect(reader).toHaveCount(0);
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
  expect(api.seen.filter(({ path }) => path === "/api/records/6/versions").map(({ bearer }) => bearer)).toEqual(["Bearer fixture-first"]);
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
  await expect(page.getByText("当前账户：合成第二账户")).toBeVisible();
  await expect(article(page, a.title)).toBeVisible();
  await expect(article(page, protectedRecord.title)).toHaveCount(0);
  await expect(page.getByText("该账户获准的发布原文")).toHaveCount(0);
  expect(api.disallowed).toEqual([]);
});

test("mobile selector opens, changes category, remains within viewport and reader takes the screen", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 720 });
  await routeArchive(page).attach;
  await page.goto(baseURL + "/?view=grade&grade=八上&layout=grid");
  await expect(article(page, a.title)).toBeVisible();
  await expect(page.getByRole("navigation", { name: "史事与栏目" })).toBeHidden();
  const control = page.locator("summary").filter({ hasText: "筛选" });
  await control.click();
  const filters = page.getByRole("navigation", { name: "史事与栏目" });
  await expect(filters).toBeVisible();
  const box = await filters.boundingBox();
  expect(box?.x ?? -1).toBeGreaterThanOrEqual(0);
  expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(320);
  await filters.getByRole("link", { name: "外史" }).click();
  await expect(filters).toBeHidden();
  await expect(page.locator("summary")).toBeFocused();
  await expect(article(page, history.title)).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  await article(page, history.title).click();
  const reader = page.getByRole("dialog", { name: "史事详情" });
  const title = reader.getByRole("heading", { name: history.title });
  await expect(title).toBeVisible();
  // 旧版 base.css 的 h2 为 500；PR #26 的阅读器字体修复恢复该档案排版。
  await expect(title).toHaveCSS("font-weight", "500");
  expect(await reader.boundingBox()).toMatchObject({ x: 0, y: 0, width: 320, height: 720 });
  await reader.getByRole("button", { name: "返回" }).click();
  await expect(reader).toHaveCount(0);
  await page.setViewportSize({ width: 768, height: 844 });
  await expect(filters).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(768);
});

test("legacy search, random reading and private-browser annotations are interactive", async ({ page }) => {
  await routeArchive(page).attach;
  await page.goto(baseURL + "/?view=zhengshi");
  await page.getByRole("button", { name: "搜索全部史事" }).click();
  const search = page.getByRole("dialog", { name: "史海钩沉" });
  await search.getByRole("searchbox", { name: "搜索史事关键词" }).fill(a.title);
  await expect(search.getByRole("link", { name: new RegExp(a.title) })).toBeVisible();
  await expect(search.getByRole("link", { name: new RegExp(b.title) })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "随机品读" }).click();
  const random = page.getByRole("dialog", { name: "随机品读" });
  await random.getByRole("button", { name: "按年级" }).click();
  await random.getByRole("combobox", { name: "随机品读学期" }).selectOption("七下");
  await random.getByRole("button", { name: "摇一签" }).click();
  await expect(random.getByRole("heading", { name: b.title })).toBeVisible();
  await random.getByRole("link", { name: "阅读全文", exact: false }).click();
  const dialogue = page.getByRole("dialog", { name: "史事详情" });
  const notes = dialogue.getByRole("region", { name: "雁过留声" });
  await notes.getByLabel("评注内容").fill("合成本地笔记");
  await notes.getByRole("button", { name: "留下评注" }).click();
  await expect(notes.getByText("合成本地笔记")).toBeVisible();
  await page.reload();
  await expect(notes.getByText("合成本地笔记")).toBeVisible();
});

test("search keeps criteria through reading and reopening only until clear or an account switch", async ({ page }) => {
  await page.addInitScript(() => {
    if (!localStorage.getItem("site_token")) localStorage.setItem("site_token", "fixture-first");
  });
  await page.route((url) => url.origin !== baseURL, (route) => route.abort());
  const api = routeArchive(page, {
    select: (type, bearer) => type === "zhengshi"
      ? (bearer === "Bearer fixture-first" ? [a, b, protectedRecord] : [a, b]) : [],
  });
  await api.attach;
  await page.goto(baseURL + "/?view=zhengshi");
  const trigger = page.getByRole("button", { name: "搜索全部史事" });
  const search = page.getByRole("dialog", { name: "史海钩沉" });
  const box = search.getByRole("searchbox", { name: "搜索史事关键词" });
  const gradeMode = search.getByRole("button", { name: "年级", exact: true });
  const grade = search.getByRole("combobox", { name: "筛选学期" });
  const hits = search.getByRole("list", { name: "搜索结果" }).getByRole("link");
  const close = search.getByRole("button", { name: "关闭对话框" });
  const submit = search.getByRole("button", { name: "搜索", exact: true });
  const hint = search.locator(".archive-search-hint");
  await trigger.click();
  await gradeMode.click();
  await close.click();
  await trigger.click();
  await expect(gradeMode).toHaveAttribute("aria-pressed", "true");
  await expect.soft(hint).toBeVisible();
  await search.getByRole("button", { name: "清除", exact: true }).click();
  await submit.click();
  await expect(hits).toHaveCount(3);
  await close.click();
  await trigger.click();
  await expect.soft(hits).toHaveCount(3);
  await box.fill("正史");
  await gradeMode.click();
  await grade.selectOption(a.grade);
  await search.getByRole("button", { name: "搜索", exact: true }).click();
  await expect(hits).toHaveCount(1);
  await expect(hits.first()).toContainText(a.title);
  await hits.first().click();
  const reader = page.getByRole("dialog", { name: "史事详情" });
  await expect(reader.getByRole("heading", { name: a.title })).toBeVisible();
  await reader.getByRole("button", { name: "返回" }).click();
  await expect(reader).toHaveCount(0);
  await expect(search).toHaveCount(0);
  const readsBeforeReopen = api.seen.length;
  await trigger.click();
  await expect(box).toHaveValue("正史");
  await expect(gradeMode).toHaveAttribute("aria-pressed", "true");
  await expect(grade).toHaveValue(a.grade);
  await expect(hits).toHaveCount(1);
  await expect(hits.first()).toContainText(a.title);
  expect(api.seen.slice(readsBeforeReopen)).toContainEqual(expect.objectContaining({
    path: "/api/records", bearer: "Bearer fixture-first",
    query: new URLSearchParams({ type: "xishi", status: "approved" }),
  }));
  await search.getByRole("button", { name: "清除", exact: true }).click();
  await search.getByRole("button", { name: "关闭对话框" }).click();
  await expect(search).toHaveCount(0);
  await trigger.click();
  await expect(box).toHaveValue("");
  await expect(gradeMode).toHaveAttribute("aria-pressed", "false");
  await expect(hits).toHaveCount(0);
  await box.fill("换号前");
  await expect(search.getByRole("link", { name: /换号前可读条目/ })).toBeVisible();
  await search.getByRole("button", { name: "关闭对话框" }).click();
  await expect(search).toHaveCount(0);
  await page.evaluate(() => {
    const newValue = "fixture-second";
    localStorage.setItem("site_token", newValue);
    window.dispatchEvent(new StorageEvent("storage", {
      key: "site_token", oldValue: "fixture-first", newValue, storageArea: localStorage,
    }));
  });
  await expect(page.getByText("当前账户：合成第二账户")).toBeVisible();
  await trigger.click();
  await expect(box).toHaveValue("");
  await expect(search.locator(".archive-search-hint")).toBeVisible();
  await box.fill("换号前");
  await expect(search.getByText("未找到匹配记录")).toBeVisible();
  await expect(search.getByRole("link", { name: /换号前可读条目/ })).toHaveCount(0);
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
  changed = true;
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await expect(page.getByRole("alert")).toContainText("史事加载失败");
  await expect(article(page, a.title)).toHaveCount(0);
  returned = true;
  await page.getByRole("button", { name: "重试", exact: true }).click();
  await expect(article(page, "重新确认的合成正史")).toBeVisible();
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
