import qrcode from "qrcode-generator";
import { zipSync } from "fflate";

export type SharePageRecord = {
  id: number;
  title: string;
  date: string;
  grade: string;
  type: "zhengshi" | "waishi" | "xishi";
  body: string;
  commentary: string;
  notes: string;
};

const WIDTH = 1200;
const PADDING = 104;
const MAX_HEIGHT = 4096;
const MIN_HEIGHT = 1120;
const FOOTER = 260;
const PAPER = "#f3efe3";
const INK = "#302d25";
const RED = "#963f34";
const MUTED = "#6d6455";
const RULE = "#cfc2ac";
const SERIF =
  '"Noto Serif SC", "Noto Serif CJK SC", "Songti SC", SimSun, serif';
const SANS =
  '"Noto Sans SC", "Noto Sans CJK SC", "PingFang SC", "Microsoft YaHei", sans-serif';
const CATEGORY = { zhengshi: "正史", waishi: "外史", xishi: "戏史" };

const fonts = {
  title: "700 66px " + SERIF,
  body: "42px " + SERIF,
  section: "700 40px " + SERIF,
  note: "36px " + SERIF,
  meta: "32px " + SANS,
  footer: "31px " + SANS,
  brand: "700 46px " + SERIF,
};

type Row = {
  text: string;
  font: string;
  color: string;
  height: number;
  kind?: "rule" | "gap";
};
type Page = { rows: Row[]; rowsHeight: number };

function plain(value: string) {
  // Preserve text and paragraph boundaries whilst removing existing reader markup.
  return value
    .replace(/\[\/?(?:b|l|=|poem)\]/g, "")
    .replace(/\[([^\[\]\n]+)\]\([^)\n]*\)/g, "$1")
    .replace(/\*\*([^*\n]+)\*\*/g, "$1")
    .replace(/\r\n?/g, "\n");
}

function wrap(
  context: CanvasRenderingContext2D,
  value: string,
  font: string,
  width: number,
) {
  context.font = font;
  const characters = [...value];
  const output: string[] = [];
  let line = "";
  const forbiddenStart = /^[，。、；：？！）》」』】〕…]/u;
  const forbiddenEnd = /[（《「『【〔]$/u;
  for (const char of characters) {
    if (line && context.measureText(line + char).width > width) {
      // Leave a little line-end allowance for Chinese closing punctuation.
      const list = [...line];
      const keep = forbiddenStart.test(char) || forbiddenEnd.test(line);
      if (keep && list.length > 1) {
        const carry = list.pop()!;
        output.push(list.join(""));
        line = carry + char;
      } else {
        output.push(line);
        line = char;
      }
    } else line += char;
  }
  output.push(line);
  return output;
}

function makeRows(
  context: CanvasRenderingContext2D,
  entry: SharePageRecord,
): Row[] {
  const rows: Row[] = [];
  const text = (
    value: string,
    font: string,
    color: string,
    height: number,
    indent = false,
  ) => {
    for (const paragraph of value.split("\n")) {
      if (!paragraph.trim()) {
        rows.push({ text: "", font, color, height: 32, kind: "gap" });
        continue;
      }
      const prefix = indent && !/^\s/u.test(paragraph) ? "　　" : "";
      for (const line of wrap(
        context,
        prefix + paragraph,
        font,
        WIDTH - PADDING * 2,
      )) {
        rows.push({ text: line, font, color, height });
      }
    }
  };
  const gap = (height: number) =>
    rows.push({
      text: "",
      font: fonts.meta,
      color: MUTED,
      height,
      kind: "gap",
    });
  const rule = () =>
    rows.push({
      text: "",
      font: fonts.meta,
      color: RULE,
      height: 36,
      kind: "rule",
    });
  text(entry.title, fonts.title, INK, 91);
  if (entry.date) text(entry.date, fonts.meta, MUTED, 50);
  rows.push({
    text: "",
    font: fonts.meta,
    color: RED,
    height: 48,
    kind: "rule",
  });
  gap(32);
  text(plain(entry.body), fonts.body, INK, 72, true);
  for (const [label, source] of [
    ["史评", entry.commentary],
    ["史官注释", entry.notes],
  ] as const) {
    if (!plain(source).trim()) continue;
    gap(30);
    rule();
    text(label, fonts.section, RED, 64);
    gap(12);
    text(plain(source), fonts.note, INK, 64);
  }
  return rows;
}

function paginate(rows: Row[]) {
  const available = MAX_HEIGHT - 200 - FOOTER - 36;
  const pages: Page[] = [{ rows: [], rowsHeight: 0 }];
  for (const row of rows) {
    let page = pages[pages.length - 1]!;
    if (page.rows.length && page.rowsHeight + row.height > available) {
      page = { rows: [], rowsHeight: 0 };
      pages.push(page);
    }
    page.rows.push(row);
    page.rowsHeight += row.height;
  }
  return pages;
}

function drawPage(
  canvas: HTMLCanvasElement,
  page: Page,
  entry: SharePageRecord,
  number: number,
  total: number,
) {
  canvas.width = WIDTH;
  canvas.height = Math.max(MIN_HEIGHT, 200 + page.rowsHeight + FOOTER + 36);
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("canvas unavailable");
  ctx.fillStyle = PAPER;
  ctx.fillRect(0, 0, WIDTH, canvas.height);
  ctx.textBaseline = "top";
  const line = (
    y: number,
    color = RULE,
    length = WIDTH - PADDING * 2,
    weight = 2,
  ) => {
    ctx.strokeStyle = color;
    ctx.lineWidth = weight;
    ctx.beginPath();
    ctx.moveTo(PADDING, y);
    ctx.lineTo(PADDING + length, y);
    ctx.stroke();
  };
  const print = (
    value: string,
    x: number,
    y: number,
    font: string,
    color: string,
    align: CanvasTextAlign = "left",
  ) => {
    ctx.font = font;
    ctx.fillStyle = color;
    ctx.textAlign = align;
    ctx.fillText(value, x, y);
  };
  ctx.strokeStyle = RED;
  ctx.lineWidth = 2;
  ctx.strokeRect(PADDING, 68, 62, 62);
  print("15", PADDING + 31, 83, "34px " + SANS, RED, "center");
  print("十五班史记", PADDING + 82, 76, fonts.brand, INK);
  print(
    [CATEGORY[entry.type], entry.grade].filter(Boolean).join(" · "),
    WIDTH - PADDING,
    86,
    fonts.meta,
    MUTED,
    "right",
  );
  line(158);
  print("CHRONICLES OF CLASS XV", PADDING, 178, "26px " + SANS, RED);
  if (total > 1)
    print(
      `第 ${number} / ${total} 页`,
      WIDTH - PADDING,
      178,
      "26px " + SANS,
      MUTED,
      "right",
    );
  let y = 236;
  for (const row of page.rows) {
    if (row.kind === "rule")
      line(
        y + 12,
        row.color,
        row.color === RED ? 92 : undefined,
        row.color === RED ? 5 : 2,
      );
    else if (row.kind !== "gap")
      print(row.text, PADDING, y, row.font, row.color);
    y += row.height;
  }

  const footerY = canvas.height - FOOTER;
  line(footerY);
  print(
    "秉笔直书，存史留真。",
    PADDING,
    footerY + 35,
    "700 39px " + SERIF,
    INK,
  );
  print("壹拾伍班班史编纂委员会", PADDING, footerY + 95, fonts.footer, MUTED);
  const link = "https://history.qingran.vip/records/" + entry.id;
  print(link, PADDING, footerY + 170, "26px " + SANS, MUTED);
  const qr = qrcode(0, "M");
  qr.addData(link);
  qr.make();
  const count = qr.getModuleCount();
  const scale = Math.floor(158 / (count + 8));
  const qrSize = (count + 8) * scale;
  const qrX = WIDTH - PADDING - qrSize;
  const qrY = footerY + 37;
  ctx.fillStyle = "#fff";
  ctx.fillRect(qrX, qrY, qrSize, qrSize);
  ctx.fillStyle = INK;
  for (let row = 0; row < count; row++) {
    for (let col = 0; col < count; col++) {
      if (qr.isDark(row, col))
        ctx.fillRect(
          qrX + (col + 4) * scale,
          qrY + (row + 4) * scale,
          scale,
          scale,
        );
    }
  }
  return new Promise<Blob>((resolve, reject) =>
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error("PNG unavailable"));
    }, "image/png"),
  );
}

export async function renderSharePage(
  entry: SharePageRecord,
  filename: string,
  signal: AbortSignal,
) {
  // All export content is local; no external font or image requests are generated here.
  await document.fonts.ready;
  await Promise.all([
    document.fonts.load(fonts.title, entry.title),
    document.fonts.load(fonts.body, "史事正文"),
  ]);
  signal.throwIfAborted();
  const canvas = document.createElement("canvas");
  const measure = canvas.getContext("2d");
  if (!measure) throw new Error("canvas unavailable");
  const pages = paginate(makeRows(measure, entry));
  const images: Record<string, Uint8Array> = {};
  let single: Blob | undefined;
  try {
    for (let i = 0; i < pages.length; i++) {
      signal.throwIfAborted();
      const png = await drawPage(canvas, pages[i]!, entry, i + 1, pages.length);
      if (pages.length === 1) single = png;
      else
        images[`${filename}_${String(i + 1).padStart(3, "0")}.png`] =
          new Uint8Array(await png.arrayBuffer());
    }
    signal.throwIfAborted();
    if (single) return { blob: single, extension: ".png", pages: 1 };
    // One download even on mobile: PNG files in a ZIP rather than multiple blocked download events.
    return {
      blob: new Blob(
        [zipSync(images, { level: 0 }) as Uint8Array<ArrayBuffer>],
        { type: "application/zip" },
      ),
      extension: ".zip",
      pages: pages.length,
    };
  } finally {
    canvas.width = 1;
    canvas.height = 1;
  }
}
