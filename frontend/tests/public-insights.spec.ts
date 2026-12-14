import { expect, test, type Page } from "@playwright/test";

const origin = process.env.REACT_TEST_DEV_SERVER === "1" ? "http://127.0.0.1:4174" : "http://127.0.0.1:4173";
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
} = {}) {
  const calls: Array<{ path: string; bearer: string }> = [];
  await page.addInitScript((value) => localStorage.setItem("site_token", value), fixtureToken);
  await page.route((url) => url.origin !== origin, (route) => route.abort());
  await page.route((url) => url.origin === origin && url.pathname.startsWith("/api/"), async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const bearer = request.headers().authorization ?? "";
    calls.push({ path: url.pathname, bearer });
    if (url.pathname === "/api/auth/me") return route.fulfill({ json: {
      id: 5001, username: "parity-fixture", role: "Reviewer", accessLevel: 2, rosterVerified: false,
    } });
    if (url.pathname === "/api/config/public") return route.fulfill({ json: { defaultGrade: "八上" } });
    if (url.pathname === "/api/characters") return route.fulfill({ json: persons });
    if (url.pathname === "/api/records") {
      if (!bearer) await options.holdPublicRecords?.();
      if (!bearer && options.emptyGraph?.()) {
        return route.fulfill({ json: records.filter((item) => item.type === url.searchParams.get("type"))
          .map((item) => ({ ...item, access_level: 2 })) });
      }
      if (!bearer && options.failPublic?.() && url.searchParams.get("type") === "xishi") {
        return route.fulfill({ status: 503, json: { error: "synthetic unavailable" } });
      }
      // Consciously return leaked synthetic rows to exercise frontend fail-closed filters too.
      return route.fulfill({ json: records.filter((item) => item.type === url.searchParams.get("type")) });
    }
    if (url.pathname === "/api/records/181") {
      return route.fulfill({ json: !bearer && options.revokePublic?.()
        ? { ...records[0], access_level: 2 } : records[0] });
    }
    if (url.pathname === "/api/records/181/versions") {
      return route.fulfill({ json: [
        { id: 1832, record_id: 181, status: "published", access_level: 2, name: "内部阅读版", is_default: 1, body: "合成受限正文" },
        { id: 1811, record_id: 181, status: "draft", access_level: 0, name: "合成草稿版本", is_default: 0, body: "合成草稿正文" },
        { id: 1812, record_id: 181, status: "published", access_level: 0, name: "原文", is_default: 0, body: "合成公开可阅读正文" },
      ] });
    }
    return route.fulfill({ json: [] });
  });
  return calls;
}

test("three public statistics views count only approved level-zero records, even when signed in", async ({ page }) => {
  const calls = await setup(page);
  await page.goto(origin + "/?view=stats");
  const summary = page.getByRole("region", { name: "统计文字摘要" });
  await expect(summary.getByText("合成甲：1 条")).toBeVisible();
  await expect(summary.getByText("合成乙：1 条")).toBeVisible();
  await page.getByRole("button", { name: "字数分布" }).click();
  await expect(summary.getByText("八上：1 条，平均 4 字")).toBeVisible();
  await page.getByRole("button", { name: "时间分布" }).click();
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
