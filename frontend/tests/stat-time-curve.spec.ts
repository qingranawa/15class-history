import { expect, test } from "@playwright/test";

test("time statistics render a bounded curve through the same eighteen points", async ({ page, baseURL }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  const counts = Array.from({ length: 18 }, (_, month) => [1, 9, 2, 7, 3, 5][month % 6]!);
  const records = counts.flatMap((count, month) => Array.from({ length: count }, (_, entry) => ({
    id: month * 10 + entry + 1,
    grade: "八上", title: "合成史事", type: "zhengshi", status: "approved", access_level: 0,
    date: new Date(Date.UTC(2025, month, 2)).toISOString().slice(0, 10),
  })));
  await page.route((url) => url.origin !== baseURL, (route) => route.abort());
  await page.route((url) => url.origin === baseURL && url.pathname.startsWith("/api/"), async (route) => {
    const location = new URL(route.request().url());
    if (location.pathname === "/api/records") {
      return route.fulfill({ json: location.searchParams.get("type") === "zhengshi" ? records : [] });
    }
    if (location.pathname === "/api/config/public") return route.fulfill({ json: { defaultGrade: "八上" } });
    return route.fulfill({ json: [] });
  });
  await page.goto("/?view=stats");
  const stats = page.getByRole("region", { name: "班史统计" });
  await stats.getByRole("button", { name: "时间分布", exact: true }).click();
  const plot = stats.locator(".archive-stat-line-plot");
  const series = plot.locator(".archive-stat-series");
  await expect(series).toHaveAttribute("d", /^M.+C/);
  await plot.locator("svg").scrollIntoViewIfNeeded();
  await expect(plot.locator("svg")).toBeInViewport();
  await expect(plot.locator("svg")).toHaveAttribute("aria-hidden", "true");
  await expect(plot.locator(".archive-stat-axis")).toHaveAttribute("y1", "86");
  await expect(plot.getByRole("button", { name: /条$/ })).toHaveCount(18);
  await expect(stats.getByRole("region", { name: "统计文字摘要" }).getByRole("listitem")).toHaveCount(18);
  await expect(plot.getByRole("button", { name: "2025-02：9 条" })).toHaveCount(1);
  const geometry = await plot.evaluate((node) => {
    const series = node.querySelector<SVGPathElement>("path.archive-stat-series")!;
    const path = series.getAttribute("d")!;
    const area = node.querySelector("path.archive-stat-area")!.getAttribute("d")!;
    const commands = [...path.matchAll(/([MC])([^MC]+)/g)]
      .map((match) => match[2]!.trim().split(/[ ,]+/).map(Number));
    const buttons = [...node.querySelectorAll<HTMLButtonElement>(".archive-stat-point")];
    const numbersClose = (n: number, m: number) => Math.abs(n - m) < 0.001;
    const endpointsMatch = commands.every((values, i) =>
      numbersClose(values[values.length - 2]!, parseFloat(buttons[i]!.style.left)) &&
      numbersClose(values[values.length - 1]!, parseFloat(buttons[i]!.style.top)));
    let curves = false;
    const controlsBounded = commands.slice(1).every(([x1, y1, x2, y2, x, y], i) => {
      const previous = commands[i]!;
      const x0 = previous[previous.length - 2]!;
      const y0 = previous[previous.length - 1]!;
      if ([x1, y1, x2, y2, x, y].some((n) => n === undefined || !Number.isFinite(n))) return false;
      const dx = x! - x0, dy = y! - y0;
      curves ||= Math.abs(dx * (y1! - y0) - dy * (x1! - x0)) > 0.001 ||
        Math.abs(dx * (y2! - y0) - dy * (x2! - x0)) > 0.001;
      return [x1!, x2!].every((v) => v >= x0 && v <= x!) &&
        [y1!, y2!].every((v) => v >= Math.min(y0, y!) && v <= Math.max(y0, y!));
    });
    return { segments: commands.length - 1, curves, endpointsMatch, controlsBounded,
      sameFillTop: area.startsWith(path + " L ") && area.endsWith(" Z"),
      painted: series.getTotalLength() > 0 && getComputedStyle(series).stroke !== "none",
      animated: series.getAnimations().length > 0 };
  });
  expect(geometry).toEqual({ segments: 17, curves: true, endpointsMatch: true,
    controlsBounded: true, sameFillTop: true, painted: true, animated: false });
});
