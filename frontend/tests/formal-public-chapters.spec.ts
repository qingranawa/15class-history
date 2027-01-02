import { expect, test, type Page } from "@playwright/test";

const base =
  process.env.REACT_TEST_BASE_URL ??
  (process.env.REACT_TEST_DEV_SERVER === "1"
    ? "http://127.0.0.1:4174"
    : "http://127.0.0.1:4173");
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

async function fixture(page: Page, options: {
  catalogueFailure?: () => boolean;
  denied?: () => "metadata" | "versions" | null;
  longBody?: boolean;
} = {}) {
  const calls: string[] = [];
  const unexpected: string[] = [];
  const longBody = "合成长文段落。".repeat(800);
  let anonymousPublicVersionRead = false;
  await page.route((url) => url.origin === base && url.pathname.startsWith("/api/"), async (route) => {
    const url = new URL(route.request().url());
    calls.push(url.pathname + url.search);
    if (route.request().method() !== "GET") {
      unexpected.push(route.request().method() + " " + url.pathname);
      return route.abort();
    }
    const respond = (json: unknown, status = 200) => route.fulfill({ json, status });
    switch (url.pathname) {
      case "/api/announcements/important":
        return respond({ items: [] });
      case "/api/config/public":
        return respond({ defaultGrade: "八上" });
      case "/api/biographies":
        return respond([
          { ...biography, ...(options.longBody ? { body: longBody } : {}) },
          {
            ...biography,
            ...hidden,
            id: 12,
            title: "合成撤回列传",
            person_name: "合成撤回作者",
          },
        ]);
      case "/api/committee-history":
        return respond([
          { ...committee, ...(options.longBody ? { body: longBody } : {}) },
          { ...committee, ...hidden, id: 22, title: "合成撤回委员会条例" },
        ]);
      case "/api/topics":
        return respond([
          { ...topic, ...(options.longBody ? { summary: longBody } : {}) },
          { ...topic, ...hidden, id: 32, title: "合成撤回专题" },
        ]);
      case "/api/timeline":
        return respond([
          {
            id: 51,
            source_type: "record",
            source_id: 41,
            summary: "合成年表史事摘要",
            event_date: record.date,
            display_order: 1,
            access_level: 0,
          },
          {
            id: 52,
            source_type: "committee_history",
            source_id: 21,
            summary: "合成年表委员会摘要",
            event_date: record.date,
            display_order: 2,
            access_level: 0,
          },
          {
            id: 53,
            source_type: "record",
            source_id: 42,
            summary: "合成不可见年表草稿",
            event_date: record.date,
            display_order: 3,
            access_level: 0,
          },
          {
            id: 54,
            source_type: "committee_history",
            source_id: 22,
            summary: "合成不可见年表撤回",
            event_date: record.date,
            display_order: 4,
            access_level: 0,
          },
        ]);
      case "/api/commemorations/today":
        return respond([
          {
            title: "合成禁用纪念日",
            enabled: 0,
            access_level: 0,
            yearsSince: 2,
            description: "",
          },
          {
            title: "合成受限纪念日",
            enabled: 1,
            access_level: 2,
            yearsSince: 3,
            description: "",
          },
          {
            title: "合成公开纪念日",
            enabled: 1,
            access_level: 0,
            yearsSince: 4,
            description: "合成提醒",
          },
        ]);
      case "/api/records":
        if (
          options.catalogueFailure?.() &&
          url.searchParams.get("type") === "xishi"
        ) {
          return respond({ error: "isolated catalogue unavailable" }, 503);
        }
        return respond(
          url.searchParams.get("type") === "zhengshi"
            ? [record, ...excluded]
            : [],
        );
      case "/api/records/41": {
        if (options.denied?.() === "metadata")
          return respond({ error: "isolated access denied" }, 403);
        if (url.searchParams.get("view") !== "reader") return respond(record);
        const versions =
          options.denied?.() === "versions"
            ? [
                {
                  id: 412,
                  name: "合成草稿版本",
                  record_id: 41,
                  access_level: 0,
                  status: "draft",
                  is_default: 0,
                  body: "合成不可见版本正文",
                },
                {
                  id: 413,
                  name: "合成受限版本",
                  record_id: 41,
                  access_level: 2,
                  status: "published",
                  is_default: 1,
                  body: "合成不可见版本正文",
                },
              ]
            : [
                {
                  id: 411,
                  name: "原文",
                  record_id: 41,
                  access_level: 0,
                  status: "published",
                  is_default: 1,
                  body: "合成已发布阅读正文",
                },
              ];
        return respond({ record, versions });
      }
      case "/api/records/41/versions":
        if (options.denied?.() === "versions")
          return respond([
            {
              id: 412,
              name: "合成草稿版本",
              record_id: 41,
              access_level: 0,
              status: "draft",
              is_default: 0,
              body: "合成不可见版本正文",
            },
            {
              id: 413,
              name: "合成受限版本",
              record_id: 41,
              access_level: 2,
              status: "published",
              is_default: 1,
              body: "合成不可见版本正文",
            },
          ]);
        if (!route.request().headers().authorization && !options.denied?.())
          anonymousPublicVersionRead = true;
        return respond([
          {
            id: 411,
            name: "原文",
            record_id: 41,
            access_level: 0,
            status: "published",
            is_default: 1,
            body: "合成已发布阅读正文",
          },
        ]);
      case "/api/record-comments":
        // Only the actual published Lv.0 related record is eligible; the
        // public anonymous proof must already have succeeded. The test still
        // rejects every other identifier, private/mixed or denied version,
        // authenticated lookup, owner endpoint and mutation.
        if (
          options.denied?.() ||
          !anonymousPublicVersionRead ||
          route.request().headers().authorization ||
          url.searchParams.size !== 3 ||
          url.searchParams.get("record_id") !== String(record.id) ||
          url.searchParams.get("page") !== "1" ||
          url.searchParams.get("page_size") !== "20"
        ) {
          unexpected.push(url.pathname + url.search);
          return route.abort();
        }
        return respond({
          enabled: false,
          posting_open: false,
          policy_approved: false,
          moderation_enabled: false,
          notice_version: "pending",
          privacy_notice: "",
          items: [],
          total: 0,
          page: 1,
          page_size: 20,
        });
      case "/api/records/41/relations":
      case "/api/characters":
        return respond([]);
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
    const breadcrumb = reader.getByRole("navigation", { name: "面包屑" });
    await expect(breadcrumb.locator('[aria-current="page"]')).toHaveText(
      entry.title,
    );
    await expect(breadcrumb.getByRole("link").last()).toHaveAttribute(
      "href",
      "/?view=" + entry.view,
    );
    await expect(breadcrumb).not.toContainText(entry.hidden);
    await expect(reader.getByText(entry.body, { exact: true })).toBeVisible();
    expect(calls).toContain(entry.endpoint);
    await expect(reader.getByText(/合成草稿史事|合成受限史事|不应采用的嵌入标题/)).toHaveCount(0);
    expect(calls.some((call) => call.startsWith("/api/record-comments"))).toBe(
      false,
    );
    await reader.getByRole("link", { name: /合成可读史事/ }).click();
    const archiveReader = page.getByRole("dialog", { name: "史事详情" });
    await expect(archiveReader.getByText("合成已发布阅读正文")).toBeVisible();
    await expect(
      archiveReader.getByText("在线评论功能尚未开放。"),
    ).toBeVisible();
    expect(calls).toContain(
      "/api/record-comments?record_id=41&page=1&page_size=20",
    );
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
  await controls.getByRole("combobox", { name: "学期" }).click();
  await page.getByRole("option", { name: "八上" }).click();
  await controls.getByRole("combobox", { name: "来源" }).click();
  await page.getByRole("option", { name: "史事" }).click();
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

test("standalone timeline bookmark is independent of a failed catalogue but still requires a readable record", async ({ page }) => {
  test.setTimeout(60_000);
  let failedCatalogue = true;
  let denied: "metadata" | "versions" | null = null;
  await page.route((url) => url.origin !== base, (route) => route.abort());
  const { calls, unexpected } = await fixture(page, {
    catalogueFailure: () => failedCatalogue,
    denied: () => denied,
  });
  const bookmark = base + "/?view=timeline&readingRecord=41&source=shared-link";
  const reader = page.getByRole("dialog", { name: "史事详情" });
  const timelineError = page.getByText("年表暂时无法加载。");
  await page.goto(bookmark);
  await expect(reader.getByText("合成已发布阅读正文", { exact: true })).toBeVisible();
  await expect(reader.getByText("在线评论功能尚未开放。")).toBeVisible();
  expect(calls).toContain(
    "/api/record-comments?record_id=41&page=1&page_size=20",
  );
  expect(calls).toEqual(
    expect.arrayContaining([
      "/api/records?type=xishi&status=approved",
      "/api/records/41?view=reader",
      "/api/records/41/versions",
    ]),
  );
  await reader.getByRole("button", { name: "返回" }).click();
  await expect(reader).toHaveCount(0);
  await expect(timelineError).toBeVisible({ timeout: 15_000 });
  const params = new URL(page.url()).searchParams;
  expect(params.get("view")).toBe("timeline");
  expect(params.get("source")).toBe("shared-link");
  expect(params.get("readingRecord")).toBeNull();
  failedCatalogue = false;
  await page.getByRole("button", { name: "重试", exact: true }).click();
  await expect(page.getByText("合成年表史事摘要")).toBeVisible();
  await expect(reader).toHaveCount(0);

  failedCatalogue = true;
  for (const noAccess of ["metadata", "versions"] as const) {
    denied = noAccess;
    const index = calls.length;
    await page.goto(bookmark);
    await expect(
      reader.getByText(
        noAccess === "metadata" ? "当前账户无权访问此史事" : "史事暂不可访问",
      ),
    ).toBeVisible();
    await expect(reader.getByText(/合成已发布阅读正文|合成不可见版本正文/)).toHaveCount(0);
    expect(calls.slice(index)).toContain("/api/records/41?view=reader");
    expect(calls.slice(index)).not.toContain("/api/records/41/versions");
    expect(
      calls
        .slice(index)
        .some((call) => call.startsWith("/api/record-comments")),
    ).toBe(false);
  }

  denied = null;
  const index = calls.length;
  await page.goto(bookmark + "&reading=committee&readingId=invalid");
  await expect(timelineError).toBeVisible({ timeout: 15_000 });
  await expect(reader).toHaveCount(0);
  expect(calls.slice(index)).not.toContain("/api/records/41");
  expect(calls.slice(index)).not.toContain("/api/records/41?view=reader");
  expect(
    calls.slice(index).some((call) => call.startsWith("/api/record-comments")),
  ).toBe(false);
  expect(unexpected).toEqual([]);
});

for (const [view, kind, id, title] of [
  ["biographies", "biography", 11, biography.title],
  ["committee", "committee", 21, committee.title],
  ["topics", "topic", 31, topic.title],
  ["timeline", "committee", 21, committee.title],
] as const) {
  test(`栏目书签关闭后焦点返回当前可读卡片：${view}`, async ({ page }) => {
    const { unexpected } = await fixture(page);
    await page.goto(`${base}/?view=${view}&reading=${kind}&readingId=${id}`);
    const reader = page.getByRole("dialog", { name: "班史阅读" });
    await expect(reader.getByRole("heading", { name: title, exact: true })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(reader).toHaveCount(0);
    await expect(page.getByRole("link").filter({ hasText: title })).toBeFocused();
    expect(unexpected).toEqual([]);
  });
}

for (const entry of [
  { view: "biographies", kind: "biography", id: 11, title: biography.title, selector: ".archive-relations" },
  { view: "committee", kind: "committee", id: 21, title: committee.title, selector: ".archive-relations" },
  { view: "topics", kind: "topic", id: 31, title: topic.title, selector: ".chapter-topic-items" },
] as const) {
  for (const closeVia of ["button", "history-back"] as const) {
    test(`长文栏目内返回关联史事时恢复滚动位置与链接焦点：${entry.view}/${closeVia}`, async ({ page }) => {
      await page.setViewportSize({ width: 390, height: 700 });
      const { unexpected } = await fixture(page, { longBody: true });
      await page.goto(`${base}/?view=${entry.view}&reading=${entry.kind}&readingId=${entry.id}&source=fixture`);
      const chapter = page.getByRole("dialog", { name: "班史阅读" });
      await expect(chapter.getByRole("heading", { name: entry.title, exact: true })).toBeVisible();
      const link = chapter.locator(`${entry.selector} a[data-archive-record-id="41"]`);
      await expect(link).toBeVisible();
      await link.scrollIntoViewIfNeeded();
      const before = await chapter.evaluate((element) => element.scrollTop);
      expect(before).toBeGreaterThan(80);

      await link.click();
      const record = page.getByRole("dialog", { name: "史事详情" });
      await expect(record.getByText("合成已发布阅读正文", { exact: true })).toBeVisible();
      if (closeVia === "button") {
        await record.getByRole("button", { name: "返回", exact: true }).click();
      } else {
        await page.goBack();
      }

      const reopened = page.getByRole("dialog", { name: "班史阅读" });
      await expect(reopened.getByRole("heading", { name: entry.title, exact: true })).toBeVisible();
      const restoredLink = reopened.locator(`${entry.selector} a[data-archive-record-id="41"]`);
      await expect(restoredLink).toBeFocused();
      await expect(restoredLink).toBeInViewport();
      await expect.poll(() => reopened.evaluate((element) => element.scrollTop)).toBeGreaterThan(before - 2);
      const after = await reopened.evaluate((element) => element.scrollTop);
      expect(Math.abs(after - before)).toBeLessThanOrEqual(2);
      const params = new URL(page.url()).searchParams;
      expect(params.get("readingRecord")).toBeNull();
      expect(params.get("reading")).toBe(entry.kind);
      expect(params.get("readingId")).toBe(String(entry.id));
      expect(params.get("source")).toBe("fixture");
      expect(unexpected).toEqual([]);
    });
  }
}

// Variable-size synthetic data exercise the actual normal-flow boundary between
// chapter cards, year sections and the lazy back cover, not just link visibility.
async function flowFixture(page: Page, counts: { rows: number }) {
  const date = (index: number) => (index < 2 ? "2025-11-20" : "2026-09-20");
  const body = (index: number) =>
    index % 2
      ? "合成长篇正文，用于验证动态卡片高度与卷末位置。".repeat(70)
      : "合成短篇正文。";
  const entries = (type: string) =>
    Array.from({ length: counts.rows }, (_, i) => ({
      ...record,
      id: 200 + i,
      type,
      date: date(i),
      title: "合成流式史事 " + (i + 1),
      content: body(i),
    }));
  await page.route(
    (url) => url.origin === base && url.pathname.startsWith("/api/"),
    async (route) => {
      if (route.request().method() !== "GET") return route.abort();
      const url = new URL(route.request().url());
      const response = (() => {
        switch (url.pathname) {
          case "/api/config/public":
            return { defaultGrade: "八上" };
          case "/api/records":
            return entries(url.searchParams.get("type") ?? "zhengshi");
          case "/api/committee-history":
            return Array.from({ length: counts.rows }, (_, i) => ({
              ...committee,
              id: 300 + i,
              title: "合成流式委员会 " + (i + 1),
              body: body(i),
              event_date: date(i),
            }));
          case "/api/timeline":
            return Array.from({ length: counts.rows }, (_, i) => ({
              id: 400 + i,
              source_type: i % 2 ? "committee_history" : "record",
              source_id: (i % 2 ? 300 : 200) + i,
              summary: body(i),
              event_date: date(i),
              display_order: i,
              access_level: 0,
            }));
          case "/api/biographies":
            return Array.from({ length: counts.rows }, (_, i) => ({
              ...biography,
              id: 500 + i,
              title: "合成流式列传 " + (i + 1),
              person_name: "虚构人物" + (i + 1),
              body: body(i),
            }));
          case "/api/topics":
            return Array.from({ length: counts.rows }, (_, i) => ({
              ...topic,
              id: 600 + i,
              title: "合成流式专题 " + (i + 1),
              summary: body(i),
              related_record_ids: [],
            }));
          case "/api/characters":
            return Array.from({ length: counts.rows }, (_, i) => ({
              id: 700 + i,
              name: "合成人物" + (i + 1),
              description: body(i),
            }));
          default:
            return [];
        }
      })();
      await route.fulfill({ json: response });
    },
  );
  await page.route(
    (url) => url.origin !== base,
    (route) => route.abort(),
  );
}

async function verifyArchiveFlow(page: Page) {
  const footer = page.getByRole("region", { name: "卷末" });
  await expect(footer).toBeAttached();
  // Exercise the actual deferred component rather than relying on its placeholder.
  await footer.focus();
  await expect(footer.locator(".volume-footer__frame")).toBeVisible();
  const result = await page.evaluate(() => {
    const footer = document.querySelector('[aria-label="卷末"]')!;
    const browser = document.querySelector(".archive-browser")!;
    const footerTop = footer.getBoundingClientRect().top;
    const listGroups = Array.from(
      document.querySelectorAll(".archive-records"),
    );
    const overflowed: string[] = [];
    const overlaps: string[] = [];
    const yearOverlaps: string[] = [];
    let lastYearBottom = -Infinity;
    for (const year of document.querySelectorAll(".chapter-year")) {
      const rect = year.getBoundingClientRect();
      if (rect.top < lastYearBottom - 1)
        yearOverlaps.push(year.getAttribute("aria-label") ?? "");
      lastYearBottom = rect.bottom;
    }
    for (const list of listGroups) {
      const boundary = list.getBoundingClientRect();
      const cards = Array.from(
        list.querySelectorAll(
          ":scope > .archive-record > .archive-record-link",
        ),
      );
      const rects = cards.map((card) => card.getBoundingClientRect());
      for (let i = 0; i < rects.length; i++) {
        const rect = rects[i]!;
        if (
          rect.top < boundary.top - 1 ||
          rect.bottom > boundary.bottom + 1 ||
          rect.bottom > footerTop + 1
        )
          overflowed.push(cards[i]?.textContent?.slice(0, 30) ?? String(i));
        for (let j = i + 1; j < rects.length; j++) {
          const next = rects[j]!;
          if (
            Math.min(rect.right, next.right) - Math.max(rect.left, next.left) >
              1 &&
            Math.min(rect.bottom, next.bottom) - Math.max(rect.top, next.top) >
              1
          )
            overlaps.push(i + ":" + j);
        }
      }
    }
    const visibleCards = [
      ...browser.querySelectorAll(
        "a.archive-record-link, a.chapter-card, .archive-person-card, .people-directory-card, .archive-stat-summary",
      ),
    ];
    return {
      overflowed,
      overlaps,
      yearOverlaps,
      browserBottomBeforeFooter:
        browser.getBoundingClientRect().bottom <= footerTop + 1,
      allVisibleCardsBeforeFooter: visibleCards.every(
        (card) => card.getBoundingClientRect().bottom <= footerTop + 1,
      ),
      documentFits:
        document.documentElement.scrollWidth <=
        document.documentElement.clientWidth,
    };
  });
  expect(result).toEqual({
    overflowed: [],
    overlaps: [],
    yearOverlaps: [],
    browserBottomBeforeFooter: true,
    allVisibleCardsBeforeFooter: true,
    documentFits: true,
  });
}

for (const viewport of [
  { width: 390, height: 844 },
  { width: 1440, height: 900 },
]) {
  test(
    "委员会史与跨年份年表卡片独占实际文档流，卷末不重叠（" +
      viewport.width +
      "px）",
    async ({ page }) => {
      test.setTimeout(60_000);
      await page.setViewportSize(viewport);
      await page.emulateMedia({
        colorScheme: viewport.width < 768 ? "dark" : "light",
        reducedMotion: "reduce",
      });
      const counts = { rows: 1 };
      await flowFixture(page, counts);
      for (const n of [1, 4, 0]) {
        counts.rows = n;
        for (const view of ["committee", "timeline"]) {
          await page.goto(base + "/?view=" + view);
          if (n)
            await expect(
              page.locator(".chapter-timeline > .archive-record"),
            ).toHaveCount(n);
          else
            await expect(
              page.getByText("此卷尚无记载", { exact: true }),
            ).toBeVisible();
          if (view === "timeline" && n === 4)
            await expect(page.locator(".chapter-year")).toHaveCount(2);
          await verifyArchiveFlow(page);
        }
      }
    },
  );
}

test("主时间轴与其他公开栏目保持正文在卷末之前", async ({ page }) => {
  test.setTimeout(90_000);
  const counts = { rows: 4 };
  await flowFixture(page, counts);
  for (const [width, theme] of [
    [390, "light"],
    [1440, "dark"],
  ] as const) {
    await page.setViewportSize({ width, height: 900 });
    await page.emulateMedia({ colorScheme: theme, reducedMotion: "reduce" });
    for (const view of [
      "zhengshi",
      "waishi",
      "xishi",
      "latest",
      "biographies",
      "topics",
      "characters",
      "stats",
    ]) {
      const layout =
        width >= 768 && ["zhengshi", "waishi", "xishi", "latest"].includes(view)
          ? "&layout=grid"
          : "";
      await page.goto(base + "/?view=" + view + layout);
      if (["zhengshi", "waishi", "xishi", "latest"].includes(view)) {
        await expect(
          page.locator(".archive-records > .archive-record"),
        ).toHaveCount(4);
      } else if (view === "stats") {
        await expect(
          page.getByRole("region", { name: "统计文字摘要" }),
        ).toBeVisible();
      } else {
        await expect(
          page.locator(
            ".archive-browser :is(.archive-person-card, .people-directory-card)",
          ),
        ).toHaveCount(4);
      }
      await verifyArchiveFlow(page);
    }
  }
});

for (const viewport of [
  { width: 390, height: 844 },
  { width: 1440, height: 900 },
]) {
  test(
    "史事卡片统一版式且保留章节正常流（" + viewport.width + "px）",
    async ({ page }, testInfo) => {
      test.setTimeout(120_000);
      await page.setViewportSize(viewport);
      await flowFixture(page, { rows: 4 });
      for (const colorScheme of ["light", "dark"] as const) {
        await page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
        let reference: unknown;
        for (const view of [
          "zhengshi",
          "waishi",
          "xishi",
          "latest",
          "committee",
          "timeline",
        ]) {
          await page.goto(base + "/?view=" + view);
          const cards = page.locator(".archive-records > .archive-record");
          await expect(cards).toHaveCount(4);
          await expect(cards.locator(".archive-timeline-node")).toHaveCount(4);
          await expect(cards.locator(".archive-date svg")).toHaveCount(4);
          const actual = await cards.first().evaluate((card) => {
            const list = card.parentElement!;
            const link = card.querySelector<HTMLElement>(
              ".archive-record-link",
            )!;
            const date = card.querySelector<HTMLElement>(".archive-date")!;
            const heading = card.querySelector<HTMLElement>("h2, h3")!;
            const preview =
              card.querySelector<HTMLElement>(".archive-preview")!;
            const action = card.querySelector<HTMLElement>(".archive-more")!;
            const styles = (element: HTMLElement, keys: string[]) => {
              const style = getComputedStyle(element);
              return keys.map((k) => style.getPropertyValue(k));
            };
            return {
              listWidth: Math.round(list.getBoundingClientRect().width),
              cardWidth: Math.round(link.getBoundingClientRect().width),
              cardInset: Math.round(
                link.getBoundingClientRect().left -
                  list.getBoundingClientRect().left,
              ),
              chrome: styles(link, [
                "padding-top",
                "padding-inline-start",
                "background-color",
                "border-color",
                "border-radius",
              ]),
              date: styles(date, [
                "background-color",
                "font-size",
                "line-height",
                "gap",
                "padding-inline-start",
              ]),
              heading: styles(heading, [
                "font-family",
                "font-size",
                "font-weight",
                "line-height",
                "margin-bottom",
              ]),
              preview: styles(preview, [
                "display",
                "line-height",
                "max-height",
                "white-space",
              ]),
              action: styles(action, ["color", "font-weight", "margin-top"]),
            };
          });
          if (view === "zhengshi") reference = actual;
          else expect(actual, view).toEqual(reference);
          if (view === "committee" || view === "timeline") {
            const flow = await cards.evaluateAll((items) =>
              items.every(
                (item) =>
                  getComputedStyle(item).position === "relative" &&
                  !item.hasAttribute("data-column"),
              ),
            );
            expect(flow).toBe(true);
            await verifyArchiveFlow(page);
          }
          if (
            process.env.ARCHIVE_CARD_SCREENSHOTS === "1" &&
            ["zhengshi", "committee", "timeline"].includes(view)
          ) {
            await cards.first().scrollIntoViewIfNeeded();
            await page.screenshot({
              path: testInfo.outputPath(
                view + "-" + viewport.width + "-" + colorScheme + ".png",
              ),
              animations: "disabled",
            });
          }
        }
      }
    },
  );
}
