import assert from "node:assert/strict";
import { inspectLayout } from "./react-layout-probe.mjs";
import { browserEngines } from "../../frontend/scripts/browser-engines.mjs";
const engine = process.env.REACT_VISUAL_ENGINE || "chromium";
assert.ok(["chromium", "firefox", "webkit"].includes(engine));
const browser = await browserEngines[engine].launch({
  headless: true,
  ...(engine === "chromium" && process.env.CHROMIUM_PATH
    ? { executablePath: process.env.CHROMIUM_PATH, args: ["--no-sandbox"] }
    : {}),
});
try {
  const page = await browser.newPage({
    viewport: { width: 320, height: 800 },
  });
  await page.setContent(`
        <main>
          <button id="injected-overflow" style="position:fixed;left:340px;top:20px;width:90px;height:44px">Injected</button>
          <div id="allowed-scroll" style="width:200px;overflow-x:auto"><div id="allowed-scroll-child" style="width:800px;height:20px">Intentional scroll</div></div>
          <div style="position:relative;width:200px;height:80px"><button id="overlap-control" data-ci-layout-component style="position:absolute;left:0;top:0;width:100px;height:50px;z-index:1">Target</button><div id="overlap-cover" data-ci-layout-component style="position:absolute;left:20px;top:0;width:100px;height:50px;z-index:2;background:#f00"></div></div>
          <div id="clipped-text" style="width:60px;height:20px;overflow:hidden">This text is intentionally too long to fit without clipping.</div>
          <div id="ellipsis-clipped-text" style="width:60px;height:20px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">An unexpectedly ellipsized title.</div>
          <div id="line-clamp-clipped-text" style="width:60px;height:20px;overflow:hidden;display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:1">An unexpectedly line-clamped title.</div>
          <div class="editorial-card__preview" id="intentional-clipped-preview" style="width:60px;height:20px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">An intentionally shortened preview.</div>
          <button id="invisible-control" style="position:absolute;width:0;height:0;padding:0;border:0;font-size:0">Hidden target</button>
        </main>`);
  const result = await page.evaluate(inspectLayout);
  assert.ok(
    result.offenders.some((offender) => offender.id === "injected-overflow"),
    "an out-of-viewport interactive component must be located by id",
  );
  assert.equal(
    result.offenders.some((offender) => offender.id === "allowed-scroll-child"),
    false,
    "intentional content inside a horizontal scroll container must be excluded",
  );
  assert.ok(
    result.unexpectedOverlaps.some(
      (item) =>
        item.first.id === "overlap-control" ||
        item.second.id === "overlap-control",
    ),
    "a major component overlap must identify both components",
  );
  assert.ok(
    result.obscuredControls.some(
      (item) =>
        item.control.id === "overlap-control" &&
        item.coveredBy.id === "overlap-cover",
    ),
    "a covered interactive control must identify its covering component",
  );
  assert.ok(
    result.clippedText.some((item) => item.id === "clipped-text"),
    "unexpected text clipping must be detected",
  );
  assert.ok(
    result.clippedText.some((item) => item.id === "ellipsis-clipped-text"),
    "ellipsis styling must not exempt an unexpected clipped title",
  );
  assert.ok(
    result.clippedText.some((item) => item.id === "line-clamp-clipped-text"),
    "line-clamp styling must not exempt an unexpected clipped title",
  );
  assert.equal(
    result.clippedText.some(
      (item) => item.id === "intentional-clipped-preview",
    ),
    false,
    "a component on the explicit intentional clipping allowlist remains exempt",
  );
  assert.ok(
    result.invisibleControls.some((item) => item.id === "invisible-control"),
    "a zero-size interactive control must be detected",
  );
  await page.close();
  process.stdout.write(
    "Layout probes detected off-screen, overlapping, obscured, clipped and invisible injected defects, while excluding intentional scrolling.\n",
  );
} finally {
  await browser.close();
}
