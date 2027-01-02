import { expect, test } from "@playwright/test";

test("public headings, submission and charter reader share the public grid", async ({
  page,
  baseURL,
}) => {
  test.setTimeout(120_000);
  await page.addInitScript(() =>
    localStorage.setItem("site_token", "synthetic-public-layout"),
  );
  await page.route("**/*", async (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== new URL(baseURL!).origin) return route.abort();
    if (url.pathname === "/documents/principle.pdf")
      return route.fulfill({ status: 404 });
    if (!url.pathname.startsWith("/api/")) return route.continue();
    if (route.request().method() !== "GET") return route.abort();
    if (url.pathname === "/api/auth/me")
      return route.fulfill({
        json: {
          id: 91,
          username: "synthetic_layout_reader",
          role: "user",
          accessLevel: 1,
          rosterVerified: true,
        },
      });
    if (url.pathname.includes("/publications/"))
      return route.fulfill({
        json: { items: [], total: 0, page: 1, page_size: 20 },
      });
    if (url.pathname === "/api/biographies/me")
      return route.fulfill({ json: null });
    return route.fulfill({ json: [] });
  });

  for (const width of [320, 390, 1024, 1089, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    let reference: { crumbTop: number; headingTop: number } | undefined;
    for (const path of [
      "/announcements",
      "/guide",
      "/submit",
      "/principle",
      "/joinus",
      "/rights",
      "/account",
    ]) {
      await page.goto(path);
      const heading = page.locator("main h1").first();
      await expect(heading).toBeVisible();
      const measures = await page.evaluate(() => {
        const bounds = (selector: string) =>
          document.querySelector(selector)?.getBoundingClientRect();
        const h = bounds("main h1")!;
        const crumb = bounds("main .site-breadcrumb")!;
        const brand = bounds(".site-brand")!;
        const pageGrid = bounds(
          ".publication-page, .archive-information-layout, .public-submission, .principle-page__heading, .rights-page, .account-center",
        )!;
        const reader = bounds(".principle-page__reader");
        const readerNote = bounds(".principle-page__note");
        const form = bounds(".submission-form");
        const git = bounds(".site-footer__github img");
        return {
          heading: [h.left, h.top],
          crumb: [crumb.left, crumb.bottom],
          crumbTop: crumb.top,
          brand: brand.left,
          grid: [pageGrid.left, pageGrid.width],
          reader: reader ? [reader.left, reader.right] : null,
          readerNote: readerNote ? [readerNote.left, readerNote.right] : null,
          form: form ? [form.left, form.width] : null,
          submissionEdges: [
            ".submission-header",
            ".submission-title",
            ".submission-paper",
            ".submission-actions",
          ].map((selector) => {
            const rect = bounds(selector);
            return rect ? [rect.left, rect.right] : null;
          }),
          submissionRight: [
            ".submission-header .submission-meta a",
            ".submission-count",
            ".submission-action",
          ].map((selector) => bounds(selector)?.right ?? null),
          submissionLeft: [
            ".submission-header .submission-meta p",
            "#submission-content-help",
            ".submission-actions p",
          ].map((selector) => bounds(selector)?.left ?? null),
          git: git ? [git.width, git.height] : null,
          overflow:
            document.documentElement.scrollWidth -
            document.documentElement.clientWidth,
        };
      });
      // The existing <=352px header uses its own compact 12px safe inset.
      // Public reading/form content retains the 16px mobile gutter there.
      if (width === 320) {
        expect(measures.grid[0]).toBe(16);
        expect(measures.brand).toBe(12);
      } else {
        expect(Math.abs(measures.grid[0] - measures.brand)).toBeLessThanOrEqual(
          1,
        );
      }
      expect(
        Math.abs(measures.heading[0] - measures.grid[0]),
      ).toBeLessThanOrEqual(1);
      expect(
        Math.abs(measures.crumb[0] - measures.grid[0]),
      ).toBeLessThanOrEqual(1);
      expect(measures.heading[1]).toBeGreaterThanOrEqual(measures.crumb[1]);
      if (path === "/announcements")
        reference = {
          crumbTop: measures.crumbTop,
          headingTop: measures.heading[1],
        };
      // The reader has no eyebrow, but starts its breadcrumb at the same y.
      // The account workspace intentionally remains a compact separate layout.
      if (path !== "/account") {
        expect(
          Math.abs(measures.crumbTop - reference!.crumbTop),
        ).toBeLessThanOrEqual(1);
      }
      if (path === "/guide" || path === "/submit")
        expect(
          Math.abs(measures.heading[1] - reference!.headingTop),
        ).toBeLessThanOrEqual(2);
      expect(measures.overflow).toBeLessThanOrEqual(1);
      if (path === "/submit") {
        await expect(page.getByLabel("稿件标题")).toBeVisible();
        expect(measures.form).not.toBeNull();
        expect(
          Math.abs(measures.form![1] - measures.grid[1]),
        ).toBeLessThanOrEqual(1);
        expect(
          Math.abs(measures.form![0] - measures.grid[0]),
        ).toBeLessThanOrEqual(1);
        const right = measures.grid[0] + measures.grid[1];
        for (const edges of measures.submissionEdges) {
          expect(edges).not.toBeNull();
          expect(Math.abs(edges![0] - measures.grid[0])).toBeLessThanOrEqual(1);
          expect(Math.abs(edges![1] - right)).toBeLessThanOrEqual(1);
        }
        for (const edge of measures.submissionRight) {
          expect(edge).not.toBeNull();
          expect(Math.abs(edge! - right)).toBeLessThanOrEqual(1);
        }
        for (const edge of measures.submissionLeft) {
          expect(edge).not.toBeNull();
          expect(Math.abs(edge! - measures.grid[0])).toBeLessThanOrEqual(1);
        }
        const guide = page
          .getByRole("main")
          .getByRole("link", { name: "投稿指南" });
        await expect(guide).toHaveAttribute("href", "/contribute");
        const guideBounds = await guide.boundingBox();
        expect(guideBounds!.x + guideBounds!.width).toBeLessThanOrEqual(
          measures.grid[0] + measures.form![1] + 1,
        );
      }
      if (path === "/principle") {
        await expect(
          page.getByRole("link", { name: "在腾讯文档中打开" }),
        ).toBeVisible();
        expect(measures.reader).not.toBeNull();
        expect(measures.readerNote).not.toBeNull();
        const gridRight = measures.grid[0] + measures.grid[1];
        for (const edge of [measures.reader!, measures.readerNote!]) {
          expect(Math.abs(edge[0] - measures.grid[0])).toBeLessThanOrEqual(1);
          expect(Math.abs(edge[1] - gridRight)).toBeLessThanOrEqual(1);
        }
      } else {
        const github = page.getByRole("link", { name: "GitHub", exact: true });
        await expect(github).toHaveAttribute(
          "href",
          "https://github.com/qingran-meow/15class-history",
        );
        expect(measures.git).toEqual([16, 16]);
        const mark = github.locator("img");
        await expect(mark).toHaveAttribute(
          "src",
          "/assets/github-mark-0e55a8ef.svg",
        );
        await expect(mark).toHaveAttribute("alt", "");
        await github.scrollIntoViewIfNeeded();
        await expect
          .poll(() =>
            mark.evaluate((img: HTMLImageElement) => img.naturalWidth),
          )
          .toBe(16);
      }
    }
  }
});

test("pointer navigation leaves no outline while keyboard navigation remains visible", async ({
  page,
  browserName,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.route(
    (url) => url.pathname.startsWith("/api/"),
    (route) =>
      route.fulfill({ status: 401, json: { error: "synthetic anonymous" } }),
  );
  await page.goto("/guide");
  const announcement = page.locator(
    '.site-navigation__link[href="/announcements"]',
  );
  const guide = page.locator('.site-navigation__link[href="/guide"]');
  await announcement.click();
  await expect(announcement).toHaveAttribute("aria-current", "page");
  expect(
    await announcement.evaluate((el) => getComputedStyle(el).outlineStyle),
  ).toBe("none");
  // Focus styling is CSS modality based, not a global outline reset.
  await page.keyboard.press("Tab");
  await page.keyboard.press("Shift+Tab");
  const visible = await announcement.evaluate((el) => ({
    visible: el.matches(":focus-visible"),
    outline: getComputedStyle(el).outlineStyle,
  }));
  // WebKit's platform keyboard-navigation setting can skip links; when focused,
  // the actual ring must be visible. Chromium's Tab traversal focuses links.
  if (browserName === "chromium") expect(visible.visible).toBe(true);
  if (visible.visible) expect(visible.outline).toBe("solid");
  await guide.click();
  await expect(guide).toHaveAttribute("aria-current", "page");
  expect(await guide.evaluate((el) => getComputedStyle(el).outlineStyle)).toBe(
    "none",
  );
});

test("public brand, navigation and footer share both edges through theme, identity and scrollbar changes", async ({
  browser,
  baseURL,
}) => {
  test.setTimeout(120_000);
  for (const authenticated of [false, true]) {
    const context = await browser.newContext();
    try {
      if (authenticated)
        await context.addInitScript(() =>
          localStorage.setItem("site_token", "synthetic-shell-grid"),
        );
      await context.route("**/*", (route) => {
        const url = new URL(route.request().url());
        if (url.origin !== new URL(baseURL!).origin) return route.abort();
        if (!url.pathname.startsWith("/api/")) return route.continue();
        if (route.request().method() !== "GET") return route.abort();
        if (url.pathname === "/api/auth/me" && authenticated)
          return route.fulfill({
            json: {
              id: 92,
              username: "synthetic-long-account-name-".repeat(3),
              role: "user",
              accessLevel: 1,
              rosterVerified: true,
            },
          });
        return route.fulfill({ status: 401, json: { error: "synthetic" } });
      });
      const page = await context.newPage();
      await page.goto(baseURL! + "/guide");
      await expect(page.locator("main h1")).toBeVisible();
      await expect(page.locator(".site-brand")).toHaveText("15班史记");
      await expect(page.locator(".site-footer__brand")).toHaveText("15班史记");
      const brandNumerals = await page.evaluate(async () => {
        await document.fonts.ready;
        return [
          ".site-brand .site-brand__number",
          ".site-footer__brand .site-brand__number",
        ].map((selector) => {
          const node = document.querySelector(selector)!;
          const style = getComputedStyle(node);
          return {
            text: node.textContent,
            family: style.fontFamily,
            weight: style.fontWeight,
            variant: style.fontVariantNumeric,
          };
        });
      });
      expect(brandNumerals[1]).toEqual(brandNumerals[0]);
      expect(brandNumerals[0]).toMatchObject({ text: "15", weight: "600" });
      expect(brandNumerals[0].family).toContain("Brand Numerals");
      await expect(page).toHaveTitle(/15班史记/);
      if (authenticated)
        await expect(page.locator(".account-menu > summary")).toBeVisible();
      else await expect(page.locator(".site-login-link")).toBeVisible();
      const measure = () =>
        page.evaluate(async () => {
          // Wait for the next painted layout after media-query/viewport changes.
          await new Promise<void>((resolve) =>
            requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
          );
          const box = (selector: string) =>
            document.querySelector(selector)!.getBoundingClientRect();
          const brand = box(".site-brand");
          const account = box(".site-header__account-area");
          const footer = box(".site-footer");
          const bottom = box(".site-footer__bottom");
          const github = box(".site-footer__github");
          const name = box(".site-footer__brand");
          const copyright = box(".site-footer__bottom p");
          return {
            brand: brand.left,
            account: account.right,
            footer: [footer.left, footer.right],
            bottom: [bottom.left, bottom.right],
            github: github.right,
            name: name.left,
            copyright: copyright.left,
            client: document.documentElement.clientWidth,
            scroll: document.documentElement.scrollWidth,
          };
        });
      for (const theme of ["light", "dark"] as const) {
        await page.emulateMedia({
          colorScheme: theme,
          reducedMotion: "reduce",
        });
        for (const width of [320, 390, 768, 1024, 1089, 1440, 1920]) {
          await page.setViewportSize({ width, height: 900 });
          const before = await measure();
          for (const [a, b] of [
            [before.brand, before.footer[0]],
            [before.brand, before.bottom[0]],
            [before.brand, before.name],
            [before.brand, before.copyright],
            [before.account, before.footer[1]],
            [before.account, before.bottom[1]],
            [before.account, before.github],
          ])
            expect(
              Math.abs(a - b),
              `${authenticated}/${theme}/${width}: ${JSON.stringify(before)}`,
            ).toBeLessThanOrEqual(1);
          expect(before.scroll - before.client).toBeLessThanOrEqual(1);
          // Exercise real scrollbar appearance/disappearance in this isolated
          // document, without changing the account route's scroll machinery.
          await page.evaluate(() => {
            document.documentElement.style.overflowY = "hidden";
          });
          const hidden = await measure();
          await page.evaluate(() => {
            document.documentElement.style.overflowY = "scroll";
          });
          const shown = await measure();
          await page.evaluate(() => {
            document.documentElement.style.removeProperty("overflow-y");
          });
          expect(Math.abs(hidden.brand - shown.brand)).toBeLessThanOrEqual(1);
          expect(Math.abs(hidden.account - shown.account)).toBeLessThanOrEqual(
            1,
          );
          expect(
            Math.abs(hidden.footer[0] - shown.footer[0]),
          ).toBeLessThanOrEqual(1);
          expect(Math.abs(hidden.github - shown.github)).toBeLessThanOrEqual(1);
        }
      }
    } finally {
      await context.close();
    }
  }
});

test("archive return-to-top yields the footer links without losing ordinary keyboard return", async ({
  page,
  baseURL,
}) => {
  await page.setViewportSize({ width: 320, height: 844 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.route("**/*", (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== new URL(baseURL!).origin) return route.abort();
    if (!url.pathname.startsWith("/api/")) return route.continue();
    if (route.request().method() !== "GET") return route.abort();
    return route.fulfill({
      status: url.pathname === "/api/auth/me" ? 401 : 200,
      json: url.pathname === "/api/auth/me" ? { error: "synthetic" } : [],
    });
  });
  await page.goto("/");
  await expect(page.locator("main h1")).toBeVisible();
  const top = page.getByRole("button", { name: "返回顶部" });
  const github = page.getByRole("link", { name: "GitHub", exact: true });
  await page.evaluate(() => window.scrollTo(0, 640));
  await expect(top).toBeVisible();
  await github.scrollIntoViewIfNeeded();
  await expect(top).toBeHidden();
  expect(
    await github.evaluate((link) => {
      const r = link.getBoundingClientRect();
      return link.contains(
        document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2),
      );
    }),
  ).toBe(true);
  await page.evaluate(() => window.scrollTo(0, 640));
  await expect(top).toBeVisible();
  await top.focus();
  await page.keyboard.press("Enter");
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0);
  await expect(page.getByRole("main")).toBeFocused();
});
