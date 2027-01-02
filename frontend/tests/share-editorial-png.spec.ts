import { expect, test } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { unzipSync } from "fflate";

const origin =
  process.env.REACT_TEST_BASE_URL ??
  (process.env.REACT_TEST_DEV_SERVER === "1"
    ? "http://127.0.0.1:4174"
    : "http://127.0.0.1:4173");
const paragraph =
  "此为合成测试史事，不涉及真实人员。甲乙在书桌上整理资料，编次书页，记录经过。";
const scenarios = [
  { name: "short", paragraphs: 2, notes: "", commentary: "" },
  { name: "medium", paragraphs: 6, notes: "", commentary: "" },
  { name: "long", paragraphs: 15, notes: "", commentary: "" },
  {
    name: "annotations",
    paragraphs: 3,
    notes: "合成注释甲，合成注释乙。",
    commentary: "合成史评：仅作版式验收。",
  },
  {
    name: "pagination-mobile",
    paragraphs: 90,
    notes: "分页注释末。",
    commentary: "分页史评末。",
  },
];

function pngDimensions(bytes: Uint8Array) {
  expect([...bytes.slice(0, 8)]).toEqual([137, 80, 78, 71, 13, 10, 26, 10]);
  const d = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  expect(d.getUint32(16)).toBe(1200);
  expect(d.getUint32(20)).toBeGreaterThanOrEqual(1120);
  expect(d.getUint32(20)).toBeLessThanOrEqual(4096);
}

for (const scenario of scenarios) {
  test(`share editorial actual download ${scenario.name}`, async ({
    page,
  }, testInfo) => {
    const body =
      Array.from(
        { length: scenario.paragraphs },
        (_, i) => `第${i + 1}段：${paragraph}`,
      ).join("\n\n") + "\n合成末尾验收标记。";
    const record = {
      id: 181,
      type: "zhengshi",
      grade: "八上",
      title: "合成史页验收",
      date: "2026-11-02",
      status: "approved",
      access_level: 0,
      content: body,
      honorific: scenario.commentary,
      notes: scenario.notes,
      related_character_ids: "[]",
    };
    const calls: string[] = [];
    await page.addInitScript(() => {
      const events: {
        text: string;
        width: number;
        x: number;
        canvasWidth: number;
      }[] = [];
      Object.defineProperty(window, "__shareText", { value: events });
      const original = CanvasRenderingContext2D.prototype.fillText;
      CanvasRenderingContext2D.prototype.fillText = function (
        text,
        x,
        y,
        maxWidth?,
      ) {
        if (this.canvas.width === 1200)
          events.push({
            text,
            width: this.measureText(text).width,
            x,
            canvasWidth: this.canvas.width,
          });
        if (maxWidth !== undefined) original.call(this, text, x, y, maxWidth);
        else original.call(this, text, x, y);
      };
    });
    await page.route(
      (url) => url.origin !== origin,
      (route) => route.abort(),
    );
    await page.route(
      (url) => url.origin === origin && url.pathname.startsWith("/api/"),
      async (route) => {
        const path = new URL(route.request().url()).pathname;
        if (path === "/api/config/public")
          return route.fulfill({ json: { defaultGrade: "八上" } });
        const readerVersions = [
          {
            id: 182,
            record_id: 181,
            status: "published",
            access_level: 3,
            name: "内部版",
            is_default: 1,
            body: "私密正文",
            notes: "私密注释",
            commentary: "私密史评",
          },
          {
            id: 181,
            record_id: 181,
            status: "published",
            access_level: 0,
            name: "原文",
            is_default: 0,
            body,
            notes: scenario.notes,
            commentary: scenario.commentary,
          },
        ];
        if (path === "/api/records/181") {
          calls.push(route.request().headers().authorization ?? "");
          return route.fulfill({
            json:
              new URL(route.request().url()).searchParams.get("view") ===
              "reader"
                ? { record, versions: readerVersions }
                : record,
          });
        }
        if (path === "/api/records/181/versions") {
          calls.push(route.request().headers().authorization ?? "");
          return route.fulfill({ json: readerVersions });
        }
        if (path === "/api/records") return route.fulfill({ json: [record] });
        return route.fulfill({ json: [] });
      },
    );
    if (scenario.name === "pagination-mobile") {
      await page.setViewportSize({ width: 390, height: 844 });
      await page.emulateMedia({ colorScheme: "dark" });
    }
    await page.goto(origin + "/?view=zhengshi&readingRecord=181");
    const dialog = page.getByRole("dialog", { name: "史事详情" });
    await expect(
      dialog.getByRole("button", { name: /分享此篇/ }),
    ).toBeVisible();
    const result = page.waitForEvent("download", { timeout: 30000 });
    await dialog.getByRole("button", { name: /分享此篇/ }).click();
    const download = await result;
    const saved = testInfo.outputPath(
      scenario.name + (scenario.name === "pagination-mobile" ? ".zip" : ".png"),
    );
    await download.saveAs(saved);
    const bytes = await readFile(saved);
    if (scenario.name === "pagination-mobile") {
      expect(download.suggestedFilename()).toMatch(/\.zip$/);
      const images = unzipSync(bytes);
      expect(Object.keys(images).length).toBeGreaterThan(1);
      for (const [name, data] of Object.entries(images)) {
        expect(name).toMatch(/\.png$/);
        pngDimensions(data);
      }
    } else {
      expect(download.suggestedFilename()).toMatch(/\.png$/);
      pngDimensions(bytes);
    }
    const text = await page.evaluate(() =>
      (
        window as unknown as {
          __shareText: { text: string; width: number; x: number }[];
        }
      ).__shareText
        .map((e) => e.text)
        .join(""),
    );
    const continuous = text.replace(/\s/gu, "");
    // Headers and footers legitimately occur between successive pieces of
    // a paragraph that spans page boundaries; remove known furniture only.
    const bodyText = continuous.replace(
      /秉笔直书，存史留真。壹拾伍班班史编纂委员会https:\/\/history\.qingran\.vip\/records\/18115十五班史记正史·八上CHRONICLESOFCLASSXV第\d+\/\d+页/gu,
      "",
    );
    // Exact first-to-last synthetic paragraphs, including material beyond the previous truncation cap.
    for (const line of body.split("\n").filter(Boolean))
      expect(bodyText).toContain(line);
    expect(continuous).not.toContain("私密");
    expect(continuous).not.toContain("暂无注释");
    expect(continuous).toContain("https://history.qingran.vip/records/181");
    expect(continuous.includes("史官注释")).toBe(Boolean(scenario.notes));
    if (scenario.notes) expect(continuous).toContain(scenario.notes);
    if (scenario.commentary) expect(continuous).toContain(scenario.commentary);
    expect(calls.slice(-2)).toEqual(["", ""]);
  });
}
