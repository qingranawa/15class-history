import { expect, test, type Page } from "@playwright/test";
import { mkdir } from "node:fs/promises";
import path from "node:path";

const descriptions = [
  "参与班级活动，相关事迹收录于正史。",
  "负责班级日常事务，参与班级制度建设及相关指导工作。",
  "参与班级管理，曾在班级足球赛事中担任门将。",
  "负责班级日常管理。",
  "参与班级体育活动及赛事组织。",
  "负责课堂教学，与学生交流学习经验。协助整理历次班会留下的文字资料。",
];
const people = Array.from({ length: 16 }, (_, index) => ({
  id: index + 1,
  name: `人物 ${String(index + 1).padStart(2, "0")}`,
  nicknames: [
    ["班级成员"], ["道德与法治教师", "班级指导教师"], ["卫生委员"],
    ["班主任"], ["体育委员", "赛事组织者"], [],
  ][index % 6],
  desc: descriptions[index % descriptions.length],
}));

async function mockPeople(page: Page) {
  await page.route((url) => url.pathname.startsWith("/api/"), (route) => {
    const url = new URL(route.request().url());
    const json = url.pathname === "/api/characters" ? people
      : url.pathname === "/api/config/public" ? { defaultGrade: "八上" } : [];
    return route.fulfill({ json });
  });
}

test("人物排序与关系图谱继续使用原有入口", async ({ page }) => {
  await mockPeople(page);
  await page.goto("/?view=characters&sort=alphabet&order=asc");
  const cards = page.locator(".people-directory-card");
  await expect(cards).toHaveCount(people.length);
  const sort = page.getByRole("combobox", { name: "人物排序方式" });
  await sort.click();
  await page.getByRole("option", { name: "详情字数" }).click();
  await expect.poll(() => new URL(page.url()).searchParams.get("sort")).toBe("descLength");
  await page.getByRole("button", { name: "升序", exact: true }).click();
  await expect.poll(() => new URL(page.url()).searchParams.get("order")).toBe("desc");
  await expect.poll(async () => {
    const lengths = (await cards.locator(".people-directory-card__bio").allTextContents()).map((text) => text.length);
    return lengths.every((length, index) => index === 0 || length <= lengths[index - 1]!);
  }).toBe(true);
  await sort.click();
  await page.getByRole("option", { name: "最热门（涉及史事）" }).click();
  await expect.poll(() => new URL(page.url()).searchParams.get("sort")).toBe("popularity");
  await page.getByRole("button", { name: "关系图谱" }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toBeHidden();
});

for (const [width, columns] of [[1440, 4], [1024, 3], [768, 3], [430, 2], [390, 2], [320, 1]] as const) {
  test(`人物瀑布流在 ${width}px 保持顺序和自然高度`, async ({ page }) => {
    await page.setViewportSize({ width, height: width > 768 ? 900 : 844 });
    await page.emulateMedia({ colorScheme: width === 320 || width === 768 ? "light" : "dark", reducedMotion: "reduce" });
    await mockPeople(page);
    await page.goto("/?view=characters&sort=alphabet&order=asc");
    const cards = page.locator(".people-directory-card");
    await expect(cards).toHaveCount(people.length);
    await expect.poll(() => page.locator(".people-masonry .masonry-list").evaluate((el) =>
      Number(getComputedStyle(el).getPropertyValue("--masonry-columns"))
    )).toBe(columns);
    await expect.poll(() => cards.evaluateAll((elements) => elements.map((el) => {
      const rect = el.getBoundingClientRect();
      return { x: Math.round(rect.x), y: Math.round(rect.y), right: Math.round(rect.right), bottom: Math.round(rect.bottom) };
    }).every((rect, index, rects) => {
      const previous = rects[index - 1];
      return (!previous || rect.y >= previous.y) && rects.slice(0, index).every((other) =>
        rect.right <= other.x || rect.x >= other.right || rect.y >= other.bottom || rect.bottom <= other.y
      );
    }))).toBe(true);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
    const heights = await cards.evaluateAll((elements) => elements.map((el) => Math.round(el.getBoundingClientRect().height)));
    expect(new Set(heights).size).toBeGreaterThan(1);

    if (process.env.PEOPLE_SCREENSHOT_DIR && (width === 1440 || width === 390)) {
      const directory = path.resolve(process.env.PEOPLE_SCREENSHOT_DIR);
      await mkdir(directory, { recursive: true });
      await page.locator(".people-masonry").evaluate((el) => window.scrollTo(0, el.getBoundingClientRect().top + window.scrollY - 240));
      await page.screenshot({ path: path.join(directory, `people-${width}.png`) });
    }
    if (width === 390) {
      await cards.first().click();
      await expect(page.getByRole("dialog")).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(page.getByRole("dialog")).toBeHidden();
    }
  });
}
