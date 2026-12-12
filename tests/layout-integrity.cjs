// Local synthetic-data layout smoke. It never connects to a configured API host.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { chromium, firefox, webkit } = require("playwright");

const base = process.env.HISTORY_TEST_URL || "http://127.0.0.1:8765";
const engine = process.env.PLAYWRIGHT_BROWSER || "chromium";
const browsers = { chromium, firefox, webkit };
const selected = process.env.LAYOUT_PAGES?.split(",")
  .map((value) => value.trim())
  .filter(Boolean);
const routes = {
  home: "/index.html",
  guide: "/guide.html",
  contribute: "/contribute.html",
  joinus: "/joinus.html",
  disclaimer: "/disclaimer.html",
  login: "/login.html",
  account: "/account.html",
  submit: "/submit.html",
  admin: "/admin.html",
  editorial: "/editorial.html?embedded=1",
};
const pages = selected?.length ? selected : Object.keys(routes);
const viewports = process.env.LAYOUT_VIEWPORTS
  ? process.env.LAYOUT_VIEWPORTS.split(",").map((value) => {
      const match = value.trim().match(/^(\d{3,4})x(\d{3,4})$/);
      assert.ok(match, `Invalid viewport ${value}; expected WIDTHxHEIGHT`);
      return { width: Number(match[1]), height: Number(match[2]) };
    })
  : (
      process.env.LAYOUT_WIDTHS?.split(",").map(Number) || [320, 390, 768, 1440]
    ).map((width) => ({ width, height: 900 }));
const schemes = process.env.LAYOUT_SCHEMES?.split(",").map((value) =>
  value.trim(),
) || ["light", "dark"];
const Browser = browsers[engine];
if (!Browser) throw new Error(`Unsupported browser ${engine}`);
for (const name of pages)
  assert.ok(routes[name], `Unknown page selection: ${name}`);
for (const { width, height } of viewports) {
  assert.ok(
    Number.isInteger(width) && width >= 240 && width <= 3000,
    `Invalid viewport width ${width}`,
  );
  assert.ok(
    Number.isInteger(height) && height >= 240 && height <= 3000,
    `Invalid viewport height ${height}`,
  );
}
for (const scheme of schemes)
  assert.ok(["light", "dark"].includes(scheme), `Invalid theme ${scheme}`);

function inspectLayout() {
  const visible = (element) => {
    for (
      let ancestor = element;
      ancestor && ancestor !== document.documentElement;
      ancestor = ancestor.parentElement
    ) {
      const style = getComputedStyle(ancestor);
      if (
        ancestor.hidden ||
        style.display === "none" ||
        ["hidden", "collapse"].includes(style.visibility) ||
        Number(style.opacity) === 0
      )
        return false;
    }
    return true;
  };
  const insideIntentionalScroll = (element) => {
    for (
      let parent = element.parentElement;
      parent && parent !== document.body;
      parent = parent.parentElement
    ) {
      const style = getComputedStyle(parent);
      if (
        parent.matches("[data-ci-allow-scroll]") ||
        ["auto", "scroll"].includes(style.overflowX)
      )
        return true;
    }
    return false;
  };
  const intentionalClip = (element) =>
    element.matches(
      "[data-ci-allow-clip], .is-truncated, .editorial-card__preview, .result-preview, .timeline-event-copy .content.is-overflowing",
    );
  const intentionalOverlap = (element) =>
    element.closest(
      "[data-ci-allow-overlap], .history-modal, .modal-overlay, .dropdown-menu, .grade-submenu, .tooltip, .popover",
    );
  const describe = (element) => ({
    tag: element.tagName.toLowerCase(),
    id: element.id || null,
    className: String(element.className || "").slice(0, 100),
  });
  const elements = [...document.body.querySelectorAll("*")];
  const offenders = elements.flatMap((element) => {
    if (!visible(element) || insideIntentionalScroll(element)) return [];
    const box = element.getBoundingClientRect();
    if (!box.width || !box.height) return [];
    const position = getComputedStyle(element).position;
    const isViewportControl = ["fixed", "sticky"].includes(position);
    if (
      box.left < -1 ||
      box.right > innerWidth + 1 ||
      (isViewportControl && (box.top < -1 || box.bottom > innerHeight + 1))
    ) {
      return [
        {
          tag: element.tagName.toLowerCase(),
          id: element.id || null,
          className: String(element.className || "").slice(0, 100),
          bounds: {
            left: Math.round(box.left),
            right: Math.round(box.right),
            top: Math.round(box.top),
            bottom: Math.round(box.bottom),
          },
          position,
        },
      ];
    }
    return [];
  });
  const containerOverflows = elements.flatMap((element) => {
    if (
      !visible(element) ||
      [document.body, document.documentElement].includes(element) ||
      insideIntentionalScroll(element)
    )
      return [];
    if (
      element.matches("#mainContent.container, .info-page-container") &&
      element.querySelector(":scope > .page-nav")
    )
      return [];
    const style = getComputedStyle(element);
    const box = element.getBoundingClientRect();
    if (
      !box.width ||
      style.overflowX !== "visible" ||
      element.scrollWidth <= element.clientWidth + 1
    )
      return [];
    return [
      {
        id: element.id || null,
        className: String(element.className || "").slice(0, 100),
        clientWidth: element.clientWidth,
        scrollWidth: element.scrollWidth,
      },
    ];
  });
  const clippedText = elements.flatMap((element) => {
    if (
      !visible(element) ||
      !element.textContent?.trim() ||
      insideIntentionalScroll(element) ||
      intentionalClip(element)
    )
      return [];
    const style = getComputedStyle(element);
    const hasClip =
      ["hidden", "clip"].includes(style.overflowX) ||
      ["hidden", "clip"].includes(style.overflowY) ||
      style.textOverflow === "ellipsis" ||
      Number.parseInt(style.webkitLineClamp, 10) > 0;
    const measuredClip =
      element.scrollWidth > element.clientWidth + 1 ||
      element.scrollHeight > element.clientHeight + 1;
    if (!hasClip || !measuredClip) return [];
    return [
      {
        id: element.id || null,
        className: String(element.className || "").slice(0, 100),
        client: { width: element.clientWidth, height: element.clientHeight },
        scroll: { width: element.scrollWidth, height: element.scrollHeight },
      },
    ];
  });
  const invisibleControls = elements.flatMap((element) => {
    if (
      !element.matches(
        "button, input, select, textarea, a[href], [role=button]",
      ) ||
      !visible(element)
    )
      return [];
    if (element.closest("[aria-hidden=true], [inert]")) return [];
    const box = element.getBoundingClientRect();
    if (box.width > 1 && box.height > 1) return [];
    return [describe(element)];
  });
  const obscuredControls = elements.flatMap((element) => {
    if (
      !element.matches(
        "button, input, select, textarea, a[href], [role=button]",
      ) ||
      !visible(element)
    )
      return [];
    if (
      element.closest("[aria-hidden=true], [inert]") ||
      intentionalOverlap(element)
    )
      return [];
    const box = element.getBoundingClientRect();
    if (box.width < 2 || box.height < 2) return [];
    const top = document.elementFromPoint(
      box.left + box.width / 2,
      box.top + box.height / 2,
    );
    if (
      !top ||
      top === element ||
      element.contains(top) ||
      top.contains(element) ||
      intentionalOverlap(top)
    )
      return [];
    return [{ control: describe(element), coveredBy: describe(top) }];
  });
  const overlapComponents = elements.filter((element) => {
    if (
      !visible(element) ||
      insideIntentionalScroll(element) ||
      intentionalOverlap(element)
    )
      return false;
    return element.matches(
      "[data-ci-layout-component], [role=dialog], [role=menu], [role=listbox], .view-filter-panel, .search-trigger-box, .admin-sidebar, .admin-main, .modal-container, .graph-modal, .record-reader, .timeline-event-copy, .editorial-card",
    );
  });
  const unexpectedOverlaps = [];
  for (
    let leftIndex = 0;
    leftIndex < overlapComponents.length;
    leftIndex += 1
  ) {
    const left = overlapComponents[leftIndex];
    const leftBox = left.getBoundingClientRect();
    for (const right of overlapComponents.slice(leftIndex + 1)) {
      if (
        left.contains(right) ||
        right.contains(left) ||
        intentionalOverlap(right)
      )
        continue;
      const rightBox = right.getBoundingClientRect();
      const width = Math.max(
        0,
        Math.min(leftBox.right, rightBox.right) -
          Math.max(leftBox.left, rightBox.left),
      );
      const height = Math.max(
        0,
        Math.min(leftBox.bottom, rightBox.bottom) -
          Math.max(leftBox.top, rightBox.top),
      );
      const intersection = width * height;
      const smallerArea = Math.min(
        leftBox.width * leftBox.height,
        rightBox.width * rightBox.height,
      );
      if (smallerArea > 0 && intersection / smallerArea >= 0.35)
        unexpectedOverlaps.push({
          first: describe(left),
          second: describe(right),
          overlapRatio: Number((intersection / smallerArea).toFixed(2)),
        });
    }
  }
  return {
    documentWidth: document.documentElement.scrollWidth,
    viewportWidth: innerWidth,
    offenders,
    containerOverflows,
    clippedText,
    invisibleControls,
    obscuredControls,
    unexpectedOverlaps,
  };
}

(async () => {
  const browser = await Browser.launch({
    headless: true,
    ...(engine === "chromium" ? { args: ["--no-sandbox"] } : {}),
  });
  const failures = [];
  try {
    if (process.env.LAYOUT_PROBE_TEST === "1") {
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
        result.offenders.some(
          (offender) => offender.id === "injected-overflow",
        ),
        "an out-of-viewport interactive component must be located by id",
      );
      assert.equal(
        result.offenders.some(
          (offender) => offender.id === "allowed-scroll-child",
        ),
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
        result.clippedText.some(
          (item) => item.id === "line-clamp-clipped-text",
        ),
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
        result.invisibleControls.some(
          (item) => item.id === "invisible-control",
        ),
        "a zero-size interactive control must be detected",
      );
      await page.close();
      process.stdout.write(
        "Layout probes detected off-screen, overlapping, obscured, clipped and invisible injected defects, while excluding intentional scrolling.\n",
      );
      return;
    }
    for (const name of pages)
      for (const colorScheme of schemes)
        for (const viewport of viewports) {
          const { width, height } = viewport;
          const context = await browser.newContext({ viewport, colorScheme });
          const staffPage = ["admin", "editorial"].includes(name);
          if (staffPage)
            await context.addInitScript(() => {
              localStorage.setItem(
                "admin_token",
                "synthetic-layout-admin-token",
              );
            });
          await context.tracing.start({ screenshots: true, snapshots: true });
          const page = await context.newPage();
          const errors = [];
          let failed = false;
          page.on("pageerror", (error) => errors.push(error.message));
          page.on("requestfailed", (request) =>
            errors.push(
              `${request.url()} (${request.failure()?.errorText || "request failed"})`,
            ),
          );
          page.on("console", (message) => {
            if (message.type() === "error") errors.push(message.text());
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
            if (!file)
              return route.fulfill({
                status: 200,
                contentType: "text/javascript",
                body: "",
              });
            const asset = path.join(
              process.env.HISTORY_TEST_DEPS || "/tmp/history-deps",
              file,
            );
            assert.ok(
              fs.existsSync(asset),
              `pinned fixture asset is missing: ${file}`,
            );
            return route.fulfill({
              status: 200,
              contentType: "text/javascript",
              body: fs.readFileSync(asset),
            });
          });
          await page.route("https://fonts.googleapis.com/**", (route) =>
            route.fulfill({ status: 200, contentType: "text/css", body: "" }),
          );
          await page.route("**/api/**", (route) => {
            const url = new URL(route.request().url());
            const endpoint = url.pathname.replace(/^\/api/, "");
            const body =
              endpoint === "/auth/me"
                ? {
                    id: 1,
                    username: "synthetic-layout-user",
                    role: staffPage ? "Chairperson" : "user",
                    accessLevel: staffPage ? 5 : 1,
                    rosterVerified: true,
                  }
                : ["/config", "/config/public", "/roster/meta"].includes(
                      endpoint,
                    )
                  ? {}
                  : [];
            return route.fulfill({ status: 200, json: body });
          });
          try {
            await page.goto(`${base}${routes[name]}`, {
              waitUntil: "domcontentloaded",
            });
            await page
              .waitForLoadState("networkidle", { timeout: 3000 })
              .catch(() => {});
            if (name === "admin") {
              await page.locator("#mainContent").waitFor({ state: "visible" });
              await page
                .getByRole("heading", { name: /工作台/ })
                .waitFor({ state: "visible" });
            }
            if (name === "editorial") {
              await page
                .getByRole("heading", { name: "委员会史", exact: true })
                .waitFor({ state: "visible" });
            }
            const layout = await page.evaluate(inspectLayout);
            if (layout.documentWidth > width)
              throw new Error(
                `page overflow ${layout.documentWidth}px > ${width}px; components: ${JSON.stringify(layout.offenders.slice(0, 12))}`,
              );
            if (layout.offenders.length)
              throw new Error(
                `components outside viewport: ${JSON.stringify(layout.offenders.slice(0, 12))}`,
              );
            if (layout.containerOverflows.length)
              throw new Error(
                `container overflow: ${JSON.stringify(layout.containerOverflows.slice(0, 12))}`,
              );
            if (layout.clippedText.length)
              throw new Error(
                `unexpected text clipping: ${JSON.stringify(layout.clippedText.slice(0, 12))}`,
              );
            if (layout.invisibleControls.length)
              throw new Error(
                `interactive controls have no visible bounds: ${JSON.stringify(layout.invisibleControls.slice(0, 12))}`,
              );
            if (layout.obscuredControls.length)
              throw new Error(
                `interactive controls are covered by another component: ${JSON.stringify(layout.obscuredControls.slice(0, 12))}`,
              );
            if (layout.unexpectedOverlaps.length)
              throw new Error(
                `unexpected component overlap: ${JSON.stringify(layout.unexpectedOverlaps.slice(0, 12))}`,
              );
            if (errors.length)
              throw new Error(`console/page errors: ${errors.join(" | ")}`);
            process.stdout.write(
              `PASS ${engine} ${name} ${width}x${height} ${colorScheme}\n`,
            );
          } catch (error) {
            failed = true;
            failures.push(
              `${engine} ${name} ${width}x${height} ${colorScheme}: ${error.message}`,
            );
            await page
              .screenshot({
                path: `/tmp/layout-${engine}-${name}-${width}-${colorScheme}.png`,
                fullPage: true,
              })
              .catch(() => {});
          } finally {
            if (failed) {
              await context.tracing
                .stop({
                  path: `/tmp/layout-${engine}-${name}-${width}-${colorScheme}.zip`,
                })
                .catch(() => {});
            } else {
              await context.tracing.stop().catch(() => {});
            }
            await context.close();
          }
        }
  } finally {
    await browser.close();
  }
  if (failures.length) {
    process.stderr.write(`${failures.join("\n")}\n`);
    process.exitCode = 1;
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
