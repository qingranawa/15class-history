import { expect, test, type Page } from "@playwright/test";

const base = process.env.REACT_TEST_DEV_SERVER === "1" ? "http://127.0.0.1:4174" : "http://127.0.0.1:4173";
const record = { id: 41, title: "合成可读史事", grade: "八上", date: "2026-09-20", type: "zhengshi", access_level: 0, status: "approved", content: "合成史事正文" };
const excluded = [
  { ...record, id: 42, title: "合成草稿史事", status: "draft" },
  { ...record, id: 43, title: "合成受限史事", access_level: 2 },
];
const chapter = { status: "published", access_level: 0, related_record_ids: [41, 42, 43] };
const hidden = { status: "withdrawn" };
const committee = { ...chapter, id: 21, title: "合成委员会条目", body: "合成委员会正文", notes: "合成委员会注释", commentary: "合成委员会史评", event_date: "2026-09-20" };
const biography = { ...chapter, id: 11, title: "合成读者列传", person_name: "合成读者", body: "合成列传正文" };
const topic = {
  ...chapter, id: 31, title: "合成专题词条", summary: "合成专题正文", cover_image: null,
  records: [record, ...excluded].map(({ id, title }) => ({ id, title: "不应采用的嵌入标题：" + title })),
};

async function fixture(page: Page) {
  const calls: string[] = [];
  const unexpected: string[] = [];
  await page.route((url) => url.origin === base && url.pathname.startsWith("/api/"), async (route) => {
    const url = new URL(route.request().url());
    calls.push(url.pathname + url.search);
    if (route.request().method() !== "GET") {
      unexpected.push(route.request().method() + " " + url.pathname);
      return route.abort();
    }
    const respond = (json: unknown) => route.fulfill({ json });
    switch (url.pathname) {
      case "/api/config/public": return respond({ defaultGrade: "八上" });
      case "/api/biographies": return respond([biography, { ...biography, ...hidden, id: 12, title: "合成撤回列传", person_name: "合成撤回作者" }]);
      case "/api/committee-history": return respond([committee, { ...committee, ...hidden, id: 22, title: "合成撤回委员会条例" }]);
      case "/api/topics": return respond([topic, { ...topic, ...hidden, id: 32, title: "合成撤回专题" }]);
      case "/api/timeline": return respond([
        { id: 51, source_type: "record", source_id: 41, summary: "合成年表史事摘要", event_date: record.date, display_order: 1, access_level: 0 },
        { id: 52, source_type: "committee_history", source_id: 21, summary: "合成年表委员会摘要", event_date: record.date, display_order: 2, access_level: 0 },
        { id: 53, source_type: "record", source_id: 42, summary: "合成不可见年表草稿", event_date: record.date, display_order: 3, access_level: 0 },
        { id: 54, source_type: "committee_history", source_id: 22, summary: "合成不可见年表撤回", event_date: record.date, display_order: 4, access_level: 0 },
      ]);
      case "/api/commemorations/today": return respond([
        { title: "合成禁用纪念日", enabled: 0, access_level: 0, yearsSince: 2, description: "" },
        { title: "合成受限纪念日", enabled: 1, access_level: 2, yearsSince: 3, description: "" },
        { title: "合成公开纪念日", enabled: 1, access_level: 0, yearsSince: 4, description: "合成提醒" },
      ]);
      case "/api/records": return respond(url.searchParams.get("type") === "zhengshi" ? [record, ...excluded] : []);
      case "/api/records/41": return respond(record);
      case "/api/records/41/versions": return respond([
        { id: 411, name: "原文", record_id: 41, access_level: 0, status: "published", is_default: 1, body: "合成已发布阅读正文" },
      ]);
      case "/api/records/41/relations":
      case "/api/characters": return respond([]);
      default:
        unexpected.push(url.pathname);
        return route.abort();
    }
  });
  return { calls, unexpected };
}

for (const entry of [
  { view: "biographies", kind: "biography", id: 11, title: biography.title, body: biography.body, endpoint: "/api/biographies", hidden: "合成撤回列传" },
  { view: "committee", kind: "committee", id: 21, title: committee.title, body: committee.body, endpoint: "/api/committee-history", hidden: "合成撤回委员会条例" },
  { view: "topics", kind: "topic", id: 31, title: topic.title, body: topic.summary, endpoint: "/api/topics", hidden: "合成撤回专题" },
] as const) {
  test(`公开栏目 ${entry.view} 深链及关联史事仅展示可读发布内容`, async ({ page }) => {
    const { calls, unexpected } = await fixture(page);
    await page.goto(`${base}/history/index.html?view=${entry.view}&reading=${entry.kind}&readingId=${entry.id}`);
    const reader = page.getByRole("dialog", { name: "班史阅读" });
    await expect(reader.getByRole("heading", { name: entry.title, exact: true })).toBeVisible();
    await expect(reader.getByText(entry.body, { exact: true })).toBeVisible();
    expect(calls).toContain(entry.endpoint);
    await expect(reader.getByText(/合成草稿史事|合成受限史事|不应采用的嵌入标题/)).toHaveCount(0);
    await reader.getByRole("link", { name: /合成可读史事/ }).click();
    await expect(page.getByRole("dialog", { name: "史事详情" }).getByText("合成已发布阅读正文")).toBeVisible();
    await page.goBack();
    await expect(reader.getByRole("heading", { name: entry.title, exact: true })).toBeVisible();
    await reader.getByRole("button", { name: "返回" }).click();
    await expect(reader).toHaveCount(0);
    await expect(page.getByText(entry.hidden, { exact: true })).toHaveCount(0);
    expect(unexpected).toEqual([]);
  });
}

test("年表只展示公开源，并用实际接口参数按年份、学期及来源筛选", async ({ page }) => {
  const { calls, unexpected } = await fixture(page);
  await page.goto(`${base}/?view=timeline`);
  const year = page.getByRole("region", { name: "2026年" });
  await expect(year.getByText("合成年表史事摘要")).toBeVisible();
  await expect(year.getByText("合成年表委员会摘要")).toBeVisible();
  await expect(year.getByText(/合成不可见年表/)).toHaveCount(0);
  const controls = page.getByRole("form", { name: "年表筛选" });
  await controls.getByLabel("年份").fill("2026");
  await controls.getByLabel("学期").selectOption("八上");
  await controls.getByLabel("来源").selectOption("record");
  await controls.getByRole("button", { name: "筛选" }).click();
  await expect.poll(() => calls.some((call) => {
    const url = new URL(call, base);
    return url.pathname === "/api/timeline" && url.searchParams.get("year") === "2026" &&
      url.searchParams.get("semester") === "八上" && url.searchParams.get("source") === "record";
  })).toBe(true);
  await expect(year.getByText("合成年表史事摘要")).toBeVisible();
  await expect(year.getByText("合成年表委员会摘要")).toHaveCount(0);
  expect(unexpected).toEqual([]);
});

test("今日纪念横幅只显示启用且可访问的纪念日", async ({ page }) => {
  const { calls, unexpected } = await fixture(page);
  await page.goto(`${base}/`);
  const banner = page.getByRole("complementary").filter({ hasText: "合成公开纪念日" });
  await expect(banner.getByText("今天是第 4 周年 · 合成提醒")).toBeVisible();
  await expect(page.getByText(/合成禁用纪念日|合成受限纪念日/)).toHaveCount(0);
  expect(calls).toContain("/api/commemorations/today");
  expect(unexpected).toEqual([]);
});

for (const viewport of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
  test("旧年表史事深链关闭后恢复史事卡片焦点（" + viewport.width + "px）", async ({ page }) => {
    await page.setViewportSize(viewport);
    const { unexpected } = await fixture(page);
    await page.goto(base + "/?view=timeline&readingRecord=" + record.id + "&source=shared-link");
    const reader = page.getByRole("dialog", { name: "史事详情" });
    await expect(reader.getByRole("heading", { name: record.title, exact: true })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(reader).toHaveCount(0);
    const params = new URL(page.url()).searchParams;
    expect(params.get("view")).toBe("timeline");
    expect(params.get("source")).toBe("shared-link");
    expect(params.get("readingRecord")).toBeNull();
    const link = page.getByRole("region", { name: "2026年" })
      .getByRole("link", { name: /合成可读史事/ });
    await expect(link).toBeFocused();
    await expect(link).toBeInViewport();
    expect(unexpected).toEqual([]);
  });
}
