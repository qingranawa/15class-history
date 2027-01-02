import { readFile } from "node:fs/promises";
import { expect, test, type Download } from "@playwright/test";

const grades = ["七上", "七下", "八上", "八下", "九上", "九下"] as const;
const modes = ["人物榜", "字数分布", "时间分布"] as const;
const pngSignature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

async function expectPng(download: Download) {
  expect(download.suggestedFilename()).toMatch(/\.png$/);
  const file = await download.path();
  expect(file).not.toBeNull();
  const bytes = await readFile(file!);
  expect(bytes.subarray(0, 8)).toEqual(pngSignature);
  expect(bytes.subarray(12, 16).toString()).toBe("IHDR");
  expect(bytes.readUInt32BE(16)).toBeGreaterThan(0);
  expect(bytes.readUInt32BE(20)).toBeGreaterThan(0);
}

for (const count of [0, 1, 120] as const) {
  test(`公开统计、关系图谱与分享使用 ${count} 位合成人物仍可操作`, async ({
    page,
    baseURL,
  }) => {
    if (!baseURL) throw new Error("A local React test origin is required");
    const origin = new URL(baseURL).origin;
    const people = Array.from({ length: count }, (_, index) => ({
      id: index + 1,
      name: `合成人物${String(index + 1).padStart(3, "0")}`,
      nicknames: [],
      desc: "合成人物资料。",
    }));
    const records = people.map(({ id, name }, index) => ({
      id,
      title: `${name}的合成史事`,
      type: "zhengshi",
      status: "approved",
      access_level: 0,
      grade: grades[index % grades.length],
      date: new Date(Date.UTC(2016, index, 20)).toISOString().slice(0, 10),
      content: "合成正文".repeat((index % 5) + 1),
      related_character_ids: id < count ? [id, id + 1] : [id],
    }));
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.emulateMedia({ reducedMotion: "reduce" });
    // Every API value and download is synthetic; prohibit live fallback calls.
    await page.route(
      (url) => url.origin !== origin,
      (route) => route.abort(),
    );
    await page.route(
      (url) => url.origin === origin && url.pathname.startsWith("/api/"),
      (route) => {
        const { pathname, searchParams } = new URL(route.request().url());
        if (pathname === "/api/config/public") {
          return route.fulfill({ json: { defaultGrade: "八上" } });
        }
        if (pathname === "/api/characters")
          return route.fulfill({ json: people });
        if (pathname === "/api/records") {
          return route.fulfill({
            json: searchParams.get("type") === "zhengshi" ? records : [],
          });
        }
        if (
          count === 1 &&
          (pathname === "/api/records/1" ||
            pathname === "/api/records/1/versions")
        ) {
          const versions = [
            {
              id: 1,
              record_id: 1,
              status: "published",
              access_level: 0,
              name: "原文",
              is_default: 1,
              body: records[0]!.content,
            },
          ];
          return route.fulfill({
            json: pathname.endsWith("/versions")
              ? versions
              : searchParams.get("view") === "reader"
                ? { record: records[0]!, versions }
                : records[0]!,
          });
        }
        return route.fulfill({ json: [] });
      },
    );

    await page.setViewportSize({ width: 320, height: 800 });
    await page.goto("/?view=stats");
    const stats = page.getByRole("region", { name: "班史统计" });
    for (const width of [320, 390, 430, 1440]) {
      await page.setViewportSize({ width, height: 800 });
      for (const mode of modes) {
        const tab = stats.getByRole("tab", { name: mode, exact: true });
        await tab.click();
        await expect(tab).toHaveAttribute("aria-selected", "true");
        const panel = stats.getByRole("tabpanel", { name: mode });
        if (count === 0) {
          const empty = panel.getByRole("region", { name: "暂无统计数据" });
          await expect(empty).toBeVisible();
          const geometry = await panel.evaluate((element) => {
            const container = element.getBoundingClientRect();
            const notice = element
              .querySelector(".ui-state--empty")!
              .getBoundingClientRect();
            return {
              panel: container.width,
              contained:
                notice.left >= container.left &&
                notice.right <= container.right,
            };
          });
          expect(geometry.panel).toBeGreaterThan(200);
          expect(geometry.contained).toBe(true);
          await expect(panel.locator(".archive-stat-chart")).toHaveCount(0);
        } else {
          const summary = panel.getByRole("region", { name: "统计文字摘要" });
          const frame = panel.locator(".archive-stat-chart");
          await expect(frame).toBeVisible();
          const expectedCount =
            mode === "人物榜"
              ? Math.min(count, 15)
              : mode === "字数分布"
                ? Math.min(count, grades.length)
                : count;
          await expect(summary.getByRole("listitem")).toHaveCount(
            expectedCount,
          );
          const data = frame.getByRole("button");
          await expect(data).toHaveCount(expectedCount);
          const expectedLabel =
            mode === "人物榜"
              ? count === 1
                ? "合成人物001：1 条"
                : "合成人物002：2 条"
              : mode === "字数分布"
                ? count === 1
                  ? "七上：1 条，平均 4 字"
                  : "七上：20 条，平均 12 字"
                : "2016-01：1 条";
          await expect(
            summary.getByText(expectedLabel, { exact: true }),
          ).toBeVisible();
          await frame
            .getByRole("button", { name: expectedLabel, exact: true })
            .focus();
          await expect(frame.getByRole("status")).toHaveText(expectedLabel);
          if (count === 120 && mode === "人物榜" && width === 320) {
            const focused = frame.getByRole("button", {
              name: expectedLabel,
              exact: true,
            });
            const otherLabel = "合成人物009：2 条";
            const other = frame.getByRole("button", {
              name: otherLabel,
              exact: true,
            });
            // Layout changes can dispatch a boundary event without mouse motion.
            await other.dispatchEvent("pointerover", { pointerType: "mouse" });
            await expect(focused).toBeFocused();
            await expect(frame.getByRole("status")).toHaveText(expectedLabel);
            await other.hover();
            await expect(frame.getByRole("status")).toHaveText(otherLabel);
            // Hover does not move DOM focus; actually transfer it before
            // checking that keyboard focus can regain the readout.
            await other.focus();
            await focused.focus();
            await expect(frame.getByRole("status")).toHaveText(expectedLabel);
            await other.click();
            await expect(frame.getByRole("status")).toHaveText(otherLabel);
            await focused.focus();
            await expect(frame.getByRole("status")).toHaveText(expectedLabel);
          }
          const geometry = await panel.evaluate((element) => {
            const chart = element
              .querySelector(".archive-stat-chart")!
              .getBoundingClientRect();
            const note = element
              .querySelector(".archive-stat-summary")!
              .getBoundingClientRect();
            return {
              height: chart.height,
              gap: note.top - chart.bottom,
              width: note.width,
            };
          });
          expect(geometry.width).toBeGreaterThan(200);
          expect(geometry.gap).toBeGreaterThanOrEqual(0);
          // The legacy canvas had a 450px bound. In current main React, the
          // rank is a deliberate vertical list with accessible datum buttons.
          // The two plot-style charts must still respect the same bound.
          if (mode !== "人物榜")
            expect(geometry.height).toBeLessThanOrEqual(450);
          if (mode === "时间分布" && count === 120) {
            const last = frame.getByRole("button", {
              name: "2025-12：1 条",
              exact: true,
            });
            await last.focus();
            await expect(last).toBeFocused();
            await expect(frame.getByRole("status")).toHaveText("2025-12：1 条");
            const scroller = frame.locator(".archive-stat-scroll");
            expect(
              await scroller.evaluate((element) => element.scrollLeft),
            ).toBeGreaterThan(0);
            await expect(last).toBeInViewport();
          }
        }
        const widthBudget = await page.evaluate(() => ({
          asked: window.innerWidth,
          actual: document.documentElement.scrollWidth,
        }));
        expect(widthBudget.actual, `${width}px / ${mode}`).toBeLessThanOrEqual(
          widthBudget.asked,
        );
      }
    }

    await page.setViewportSize({ width: 320, height: 800 });
    await page.goto("/?view=characters");
    const graphTrigger = page.getByRole("button", {
      name: "关系图谱",
      exact: true,
    });
    await graphTrigger.click();
    const graph = page.getByRole("dialog", { name: "人物关系图谱" });
    const downloadGraph = graph.getByRole("button", {
      name: "下载 PNG",
      exact: true,
    });
    if (count === 0) {
      await expect(
        graph.getByText("暂无匹配人物", { exact: true }),
      ).toBeVisible();
      await expect(downloadGraph).toBeDisabled();
      await expect(graph.locator(".people-graph-plot")).toHaveCount(0);
    } else {
      await expect(graph.locator(".people-graph-plot")).toBeVisible();
      await expect(
        graph.getByText(`${count} 位人物，${count - 1} 条关系。`, {
          exact: false,
        }),
      ).toBeVisible();
      await expect(graph.locator(".people-graph-plot circle")).toHaveCount(
        count,
      );
      const result = page.waitForEvent("download", { timeout: 15_000 });
      await downloadGraph.click();
      await expectPng(await result);
    }
    await page.keyboard.press("Escape");
    await expect(graph).toBeHidden();

    if (count === 1) {
      await page.goto("/?view=zhengshi&readingRecord=1");
      const reader = page.getByRole("dialog", { name: "史事详情" });
      await expect(reader.getByText("合成正文", { exact: true })).toBeVisible();
      const result = page.waitForEvent("download", { timeout: 15_000 });
      await reader.getByRole("button", { name: /分享此篇/ }).click();
      await expectPng(await result);
    }
    expect(errors).toEqual([]);
  });
}
