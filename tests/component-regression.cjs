// Point HISTORY_TEST_DEPS at a directory containing the exact CDN files:
// chart.js (4.4.7), vis.js (9.1.9), html2canvas.js (1.4.1).
const fs = require("node:fs");
const path = require("node:path");
const assert = require("node:assert/strict");
const { chromium } = require("playwright");
const baseURL = process.env.HISTORY_TEST_URL || "http://127.0.0.1:8765";
const deps = process.env.HISTORY_TEST_DEPS || "/tmp/history-deps";
const artifactsDir =
  process.env.COMPONENT_TEST_ARTIFACTS || "/tmp/component-state-artifacts";
let browser;
let activePage;
let activeCharacterCount;
let activeTrace = false;

async function handleComponentFailure(error) {
  console.error(
    `Component regression failed with ${activeCharacterCount} characters.`,
  );
  console.error(error);
  if (activePage && !activePage.isClosed()) {
    fs.mkdirSync(artifactsDir, { recursive: true });
    const screenshotPath = path.join(artifactsDir, "component-failure.png");
    try {
      await activePage.screenshot({ path: screenshotPath, fullPage: true });
      console.error(`Component failure screenshot: ${screenshotPath}`);
    } catch (captureError) {
      console.error(
        "Could not capture component failure screenshot:",
        captureError,
      );
    }
    if (activeTrace) {
      const tracePath = path.join(artifactsDir, "component-failure-trace.zip");
      try {
        await activePage.context().tracing.stop({ path: tracePath });
        console.error(`Component failure trace: ${tracePath}`);
      } catch (traceError) {
        console.error("Could not save component failure trace:", traceError);
      }
    }
  }
  try {
    await browser?.close();
  } catch (closeError) {
    console.error(
      "Could not close browser after component failure:",
      closeError,
    );
  }
  process.exitCode = 1;
}

(async () => {
  const executable =
    process.env.CHROMIUM_PATH ||
    (process.platform === "linux" && fs.existsSync("/usr/bin/chromium")
      ? "/usr/bin/chromium"
      : undefined);
  browser = await chromium.launch({
    headless: true,
    ...(executable ? { executablePath: executable } : {}),
    args: ["--no-sandbox"],
  });
  for (const count of [0, 1, 120]) {
    activeCharacterCount = count;
    const page = await browser.newPage({
      viewport: { width: 320, height: 800 },
      acceptDownloads: true,
    });
    activePage = page;
    await page.context().tracing.start({
      screenshots: true,
      snapshots: true,
      sources: true,
    });
    activeTrace = true;
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    // 使用 CI 安装的本地字体，避免远程字体请求阻塞组件测试的页面加载。
    await page.route("https://fonts.googleapis.com/**", (route) =>
      route.abort(),
    );
    const chars = Array.from({ length: count }, (_, i) => ({
      name: `人物${String(i).padStart(3, "0")}`,
      nicknames: [],
      desc: "档案",
    }));
    const records = chars.map((c, i) => ({
      id: i + 1,
      title: c.name,
      content: "测试正文",
      grade: "八上",
      date: "2026-11-20",
    }));
    await page.route("**/api/**", (route) => {
      const url = route.request().url();
      return route.fulfill({
        json: url.includes("/characters")
          ? chars
          : url.includes("/records?type=zhengshi")
            ? records
            : url.includes("/config/public")
              ? {}
              : [],
      });
    });
    await page.route("https://cdn.jsdelivr.net/**", (route) => {
      const url = route.request().url();
      const file = url.includes("chart.js")
        ? "chart.js"
        : url.includes("vis-network")
          ? "vis.js"
          : url.includes("html2canvas")
            ? "html2canvas.js"
            : null;
      return file
        ? route.fulfill({
            body: fs.readFileSync(path.join(deps, file)),
            contentType: "text/javascript",
          })
        : route.abort();
    });
    await page.goto(`${baseURL}/index.html`);
    await page.waitForFunction(() => window._historyInitialized === true);
    await page.locator("#viewFilterToggle").click();
    await page.locator('[data-type="stats"]').click();
    await page.waitForFunction(() => typeof Chart !== "undefined");
    await page.locator('[data-chart="timeline"]').click();
    if (!count)
      assert.match(await page.locator("#statsSummary").innerText(), /暂无/);
    await page.locator('.stats-tab[data-chart="characters"]').click();
    assert.equal(
      await page.evaluate(
        () => !!Chart.getChart(document.querySelector("#statsChart")),
      ),
      true,
    );
    for (const width of [320, 390, 430, 1440]) {
      await page.setViewportSize({ width, height: 800 });
      for (const chart of ["characters", "length", "timeline"]) {
        await page.locator(`.stats-tab[data-chart="${chart}"]`).click();
        const layout = await page.evaluate(() => {
          const frame = document.querySelector("#statsChartFrame");
          const summary = document.querySelector("#statsSummary");
          const chartBox = frame.getBoundingClientRect();
          const summaryBox = summary.getBoundingClientRect();
          return {
            overflow: document.documentElement.scrollWidth > innerWidth,
            frameHidden: frame.hidden,
            frameHeight: chartBox.height,
            frameBottom: chartBox.bottom,
            summaryTop: summaryBox.top,
            summaryWidth: summaryBox.width,
          };
        });
        assert.equal(layout.overflow, false);
        assert.ok(layout.summaryWidth > 200);
        if (!layout.frameHidden) {
          assert.ok(layout.frameHeight <= 450);
          assert.ok(layout.summaryTop >= layout.frameBottom);
        }
      }
    }
    await page.setViewportSize({ width: 320, height: 800 });
    // 等待 matchMedia 的 change 回调收起桌面筛选栏，再执行移动端点击。
    await page.locator("#viewFilter:not([open])").waitFor();
    await page.locator("#viewFilterToggle").click();
    await page.locator('[data-type="characters"]').click();
    await page.locator("#graphToggleBtn").click();
    if (!count) await page.getByText("暂无人物数据").waitFor();
    else await page.locator("#graphNetwork canvas").waitFor({ timeout: 20000 });
    await page.keyboard.press("Escape");
    if (count === 1) {
      await page.locator("#viewFilterToggle").click();
      await page.locator('[data-type="zhengshi"]').click();
      await page.locator(".timeline-event-copy").first().click();
      const download = page.waitForEvent("download", { timeout: 15000 });
      await page.locator("#shareRecordBtn").click();
      assert.match((await download).suggestedFilename(), /\.png$/);
    }
    assert.deepEqual(errors, []);
    console.log(`chart, graph and share: ${count} character(s) passed`);
    await page.context().tracing.stop();
    activeTrace = false;
    await page.close();
    activePage = undefined;
  }
  await browser.close();
})().catch(handleComponentFailure);
