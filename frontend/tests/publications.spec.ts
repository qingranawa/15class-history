import { expect, test, type Page } from "@playwright/test";

const annId = "ANN-12345678-1234-4234-8234-123456789012";
const docId = "DOC-12345678-1234-4234-8234-123456789012";
const restrictedId = "DOC-22345678-1234-4234-8234-123456789012";
const catId = "CAT-12345678-1234-4234-8234-123456789012";
const attachmentId = "ATT-12345678-1234-4234-8234-123456789012";
const pdf = (() => {
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Contents 4 0 R >>",
    "<< /Length 0 >>\nstream\n\nendstream",
  ];
  let file = "%PDF-1.4\n";
  const offsets = [0];
  for (const [index, object] of objects.entries()) {
    offsets.push(Buffer.byteLength(file));
    file += `${index + 1} 0 obj\n${object}\nendobj\n`;
  }
  const xref = Buffer.byteLength(file);
  file += `xref\n0 ${offsets.length}\n0000000000 65535 f \n${offsets
    .slice(1)
    .map((offset) => String(offset).padStart(10, "0") + " 00000 n \n")
    .join(
      "",
    )}trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(file);
})();
const make = (
  kind: "announcement" | "document",
  id: string,
  title: string,
) => ({
  id,
  kind,
  title,
  number: kind === "announcement" ? null : "合成〔2026〕1号",
  summary: "合成资料说明",
  body: "## 正式正文\n\n合成 **发布** 内容。\n\n<script>window.publicationXss=1</script>\n\n[恶意链接](javascript:alert(1))\n\n[安全站内链接](/principle) [外部链接](https://example.invalid)\n\n- 合成条目一\n- 合成条目二",
  category_id: catId,
  category_name: "合成通知",
  issuer: "合成发布机关",
  signatory: "合成落款",
  issue_date: "2026-12-20",
  effective_from: "2026-12-21",
  expires_at: null,
  visibility: "public",
  important: kind === "announcement",
  pinned: kind === "announcement",
  status: "published",
  effect_status: kind === "document" ? "repealed" : "not_applicable",
  publish_at: null,
  published_at: "2026-12-22T02:00:00Z",
  revision: 2,
  attachments:
    kind === "document"
      ? [
          {
            id: attachmentId,
            filename: "合成附件.pdf",
            mime: "application/pdf",
            size: pdf.byteLength,
          },
        ]
      : [],
  relations: [{ kind: "clause", target_id: "14", label: "编纂宪章相关条款" }],
});
const announcement = make("announcement", annId, "合成重要公告");
const document = make("document", docId, "合成正式文件");
const restricted = {
  ...make("document", restrictedId, "合成授权文件"),
  visibility: "committee",
};
const {
  body: _body,
  attachments: _attachments,
  relations: _relations,
  ...summary
} = announcement;
async function fixture(page: Page) {
  const calls: { path: string; query: string; bearer: string; url: string }[] =
    [];
  await page.route("**/api/**", async (route) => {
    const request = route.request(),
      url = new URL(request.url()),
      bearer = request.headers().authorization ?? "";
    calls.push({
      path: url.pathname,
      query: url.search,
      bearer,
      url: request.url(),
    });
    const result = (json: unknown, status = 200) =>
      route.fulfill({ json, status });
    if (url.pathname === "/api/auth/me")
      return bearer === "Bearer synthetic-publication-token"
        ? result({
            id: 6,
            username: "合成授权账户",
            role: "Chairperson",
            accessLevel: 5,
            rosterVerified: false,
          })
        : result({ error: "未认证" }, 401);
    if (url.pathname === "/api/announcements/important")
      return result({ items: [summary] });
    if (url.pathname === "/api/publications/categories")
      return result({
        items: [
          {
            id: catId,
            kind: url.searchParams.get("kind"),
            name: "合成通知",
            active: true,
            revision: 1,
          },
        ],
      });
    if (
      url.pathname === "/api/announcements" ||
      url.pathname === "/api/committee-documents"
    ) {
      const item = url.pathname.includes("committee-documents")
        ? document
        : announcement;
      const { body: _b, attachments: _a, relations: _r, ...row } = item;
      const pageNumber = Number(url.searchParams.get("page") ?? 1);
      return result({
        items: url.searchParams.get("q") === "没有此项" ? [] : [row],
        total: url.searchParams.get("q") === "没有此项" ? 0 : 23,
        page: pageNumber,
        page_size: 20,
      });
    }
    if (url.pathname === `/api/announcements/${annId}`)
      return result(announcement);
    if (url.pathname === `/api/committee-documents/${docId}`)
      return result(document);
    if (url.pathname === `/api/committee-documents/${restrictedId}`)
      return bearer ? result(restricted) : result({ error: "不存在" }, 404);
    if (url.pathname.endsWith("/versions"))
      return result({
        items: [
          {
            version_id: "VER-1",
            revision: 1,
            action: "published",
            created_at: "2026-12-22T02:00:00Z",
            snapshot: {
              ...(url.pathname.includes(docId) ? document : announcement),
              revision: 1,
              body: "历史合成正文。",
            },
          },
        ],
      });
    if (url.pathname.endsWith(`/attachments/${attachmentId}`))
      return bearer && url.searchParams.get("format") === "base64"
        ? result({
            id: attachmentId,
            filename: "合成附件.pdf",
            mime: "application/pdf",
            size: pdf.byteLength,
            data_base64: pdf.toString("base64"),
          })
        : result({ error: "不存在" }, 404);
    if (url.pathname === "/api/config/public")
      return result({ defaultGrade: "八上" });
    if (
      url.pathname === "/api/records" ||
      url.pathname === "/api/commemorations/today"
    )
      return result([]);
    return result({ error: "合成未定义接口" }, 404);
  });
  return calls;
}
test("publication navigation, search, pagination, safe article and version record", async ({
  page,
}, testInfo) => {
  const calls = await fixture(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/announcements");
  await expect(
    page.getByRole("heading", { name: "公告与文件。" }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "重要公告", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("link", { name: "公告", exact: true }).first(),
  ).toHaveAttribute("aria-current", "page");
  await page.getByLabel("检索公告").fill("合成");
  await page.getByRole("button", { name: "搜索", exact: true }).click();
  await expect
    .poll(() =>
      calls.some(
        (x) =>
          x.path === "/api/announcements" &&
          new URLSearchParams(x.query).get("q") === "合成",
      ),
    )
    .toBe(true);
  await page.getByRole("button", { name: "下一页" }).click();
  await expect(page).toHaveURL(/page=2/u);
  await expect(page.getByText("第 2 / 2 页")).toBeVisible();
  await page.getByRole("link", { name: "委员会文件", exact: true }).click();
  await expect(page).toHaveURL(/announcements\/documents$/u);
  await expect(page.getByText("合成〔2026〕1号")).toBeVisible();
  await page.getByRole("link", { name: "合成正式文件", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "合成正式文件", exact: true }),
  ).toBeVisible();
  await expect(
    page.locator(".publication-state").getByText("已废止", { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("link", { name: "编纂宪章相关条款" }),
  ).toHaveAttribute("href", "/principle");
  await expect(page.getByRole("link", { name: "恶意链接" })).toHaveCount(0);
  await expect(
    page.getByRole("link", { name: "安全站内链接" }),
  ).toHaveAttribute("href", "/principle");
  await expect(page.getByRole("link", { name: "外部链接" })).toHaveCount(0);
  await expect(page.locator(".publication-body script")).toHaveCount(0);
  expect(
    await page.evaluate(() =>
      Boolean((window as Window & { publicationXss?: number }).publicationXss),
    ),
  ).toBe(false);
  await page.screenshot({
    path: testInfo.outputPath("document-desktop.png"),
    fullPage: true,
  });
  await page.getByRole("button", { name: "阅读发布版本" }).click();
  await expect(page.getByText("历史合成正文。", { exact: true })).toBeVisible();
  await expect(page.getByText(/历史发布版本/)).toBeVisible();
  await page.getByRole("button", { name: "返回当前发布版本" }).click();
  await expect(page.getByText("正式正文", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "下载", exact: true }).click();
  await expect(
    page.getByRole("alert").filter({ hasText: "无法读取该附件" }),
  ).toBeVisible();
  await page.goto(`/announcements/documents/${restrictedId}`);
  await expect(
    page.getByRole("heading", { name: "文件暂不可读取" }),
  ).toBeVisible();
  const deniedBreadcrumb = page.getByRole("navigation", { name: "面包屑" });
  await expect(deniedBreadcrumb.locator('[aria-current="page"]')).toHaveText(
    "文件详情",
  );
  await expect(deniedBreadcrumb).not.toContainText(restrictedId);
  await expect(page.getByText("合成授权文件")).toHaveCount(0);
});
test("home important notice does not open a modal; five navigation rows and routes remain responsive", async ({
  page,
}, testInfo) => {
  await fixture(page);
  for (const theme of ["light", "dark"] as const) {
    for (const width of [390, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      await page.emulateMedia({ colorScheme: theme });
      await page.goto("/announcements");
      await expect(
        page.getByRole("heading", { name: "公告与文件。" }),
      ).toBeVisible();
      await expect(page.locator(".publication-rows li").first()).toBeVisible();
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      ).toBe(true);
      await page.screenshot({
        path: testInfo.outputPath(`announcements-${width}-${theme}.png`),
        fullPage: true,
      });
      if (width === 390) {
        await page.getByRole("button", { name: "打开导航菜单" }).click();
        const nav = page.getByRole("navigation", { name: "班史辅助导航" });
        const links = nav.getByRole("link");
        const expectedLinks = [
          ["首页", "/"],
          ["公告", "/announcements"],
          ["提交草稿", "/submit"],
          ["编纂宪章", "/principle"],
          ["指南", "/guide"],
        ];
        await expect(links).toHaveCount(expectedLinks.length);
        for (const [index, [name, href]] of expectedLinks.entries()) {
          await expect(links.nth(index)).toHaveAccessibleName(name);
          await expect(links.nth(index)).toHaveAttribute("href", href);
        }
        await expect(
          nav.getByRole("link", { name: "公告", exact: true }),
        ).toHaveAttribute("aria-current", "page");
        await page.keyboard.press("Escape");
      }
    }
  }
  await page.goto("/");
  await expect(
    page
      .getByRole("region", { name: "重要公告" })
      .getByRole("link", { name: "合成重要公告" }),
  ).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page
    .getByRole("region", { name: "重要公告" })
    .getByRole("link", { name: "合成重要公告" })
    .click();
  await expect(
    page.getByRole("heading", { name: "合成重要公告", exact: true }),
  ).toBeVisible();
});
test("restricted attachment download uses verified site session and no bearer in URL", async ({
  page,
}) => {
  const calls = await fixture(page);
  await page.addInitScript(() =>
    localStorage.setItem("site_token", "synthetic-publication-token"),
  );
  await page.goto(`/announcements/documents/${restrictedId}`);
  await expect(
    page.getByRole("heading", { name: "合成授权文件", exact: true }),
  ).toBeVisible();
  const breadcrumb = page.getByRole("navigation", { name: "面包屑" });
  await expect(breadcrumb.locator('[aria-current="page"]')).toHaveText(
    "合成授权文件",
  );
  await expect(
    breadcrumb.getByRole("link", { name: "委员会文件" }),
  ).toHaveAttribute("href", "/announcements/documents");
  await expect(breadcrumb).not.toContainText(restrictedId);
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "下载", exact: true }).click(),
  ]);
  expect(download.suggestedFilename()).toBe("合成附件.pdf");
  const request = calls.find((x) =>
    x.path.endsWith(`/attachments/${attachmentId}`),
  );
  expect(request?.bearer).toBe("Bearer synthetic-publication-token");
  expect(request?.query).toBe("?format=base64");
  expect(request?.url).not.toContain("synthetic-publication-token");
  await page.getByRole("button", { name: "预览 PDF" }).click();
  const preview = page.getByRole("dialog", { name: /附件预览/ });
  await expect(preview).toBeVisible();
  const blobUrl = await preview.locator("object").getAttribute("data");
  expect(blobUrl).toMatch(/^blob:/u);
  expect(
    await page.evaluate(
      async (url) =>
        Array.from(new Uint8Array(await (await fetch(url!)).arrayBuffer())),
      blobUrl,
    ),
  ).toEqual(Array.from(pdf));
  await page.keyboard.press("Escape");
  await expect(preview).toHaveCount(0);
  expect(
    await page.evaluate(async (url) => {
      try {
        await fetch(url!);
        return true;
      } catch {
        return false;
      }
    }, blobUrl),
  ).toBe(false);
});
