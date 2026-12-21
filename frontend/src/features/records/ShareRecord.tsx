import { useEffect, useRef, useState } from "react";
import { z } from "zod";
import { createApiClient } from "@/api/client";
import { calendarDateLabel } from "./model";
import { Download } from "lucide-react";
import "./archive-share.css";

import { Button } from "@/components/ui/button";

const anonymous = createApiClient({
  fetcher: (path, init) => fetch(path, { ...init, credentials: "omit" }),
});
const parentSchema = z.object({
  id: z.number().int().positive(), status: z.string(), access_level: z.number(),
  title: z.string().min(1), date: z.string().nullish(), grade: z.string().nullish(),
});
const versionSchema = z.array(z.object({
  record_id: z.number().int().positive(), status: z.string(), access_level: z.number(),
  is_default: z.union([z.boolean(), z.literal(0), z.literal(1)]),
  body: z.string().nullish(), commentary: z.string().nullish(),
}));

function plain(value: string) {
  return value.replace(/\[\/?(?:b|l|=|poem)\]/g, "").replace(/\[([^[\]\n]+)\]\([^)\n]*\)/g, "$1")
    .replace(/\*\*([^*\n]+)\*\*/g, "$1").replace(/\r\n?/g, "\n");
}

function lines(context: CanvasRenderingContext2D, text: string, width: number, cap: number) {
  const output: string[] = [];
  for (const paragraph of text.split("\n")) {
    let line = "";
    for (const char of paragraph) {
      if (line && context.measureText(line + char).width > width) {
        output.push(line);
        if (output.length >= cap) return [...output.slice(0, -1), line + "…"];
        line = "";
      }
      line += char;
    }
    output.push(line);
    if (output.length >= cap) break;
  }
  return output;
}

type Card = { title: string; date: string; grade: string; body: string; commentary: string };

function render(card: Card): Promise<Blob> {
  const canvas = document.createElement("canvas");
  const context = canvas.getContext("2d");
  if (!context) throw new Error("canvas unavailable");
  const width = 600;
  const padding = 40;
  const fonts = '"Songti SC", SimSun, serif';
  context.font = "600 32px " + fonts;
  const title = lines(context, card.title, width - padding * 2, 5);
  context.font = "16px " + fonts;
  const source = Array.from(card.body);
  const body = lines(context, plain(source.slice(0, 1600).join("")), width - padding * 2, 65);
  context.font = "14px " + fonts;
  const commentary = lines(context, plain(card.commentary).slice(0, 800), width - padding * 2, 24);
  const height = 168 + title.length * 42 + body.length * 28 + commentary.length * 25 +
    (source.length > 1600 || body.length >= 65 ? 38 : 0);
  canvas.width = width * 2; canvas.height = height * 2;
  context.scale(2, 2);
  context.fillStyle = "#f7f3eb"; context.fillRect(0, 0, width, height);
  context.strokeStyle = "#d9c9b9"; context.strokeRect(.5, .5, width - 1, height - 1);
  context.textBaseline = "top";
  let y = 35;
  const draw = (items: string[], size: string, color: string, position: CanvasTextAlign, step: number) => {
    context.font = size + " " + fonts;
    context.fillStyle = color; context.textAlign = position;
    const x = position === "center" ? width / 2 : position === "right" ? width - padding : padding;
    for (const line of items) { context.fillText(line, x, y, width - 2 * padding); y += step; }
  };
  draw(title, "600 32px", "#9c3326", "center", 42);
  if (card.grade) draw([card.grade], "14px", "#9c3326", "center", 22);
  if (card.date) draw([card.date], "14px", "#59616c", "center", 22);
  y += 14;
  draw(body, "16px", "#25221e", "left", 28);
  if (source.length > 1600 || body.length >= 65) draw(["（内容节选，请打开班史阅读全文）"], "14px", "#59616c", "left", 38);
  if (card.commentary) {
    y += 12;
    context.beginPath(); context.setLineDash([4, 4]); context.moveTo(padding, y); context.lineTo(width - padding, y); context.stroke();
    context.setLineDash([]);
    y += 14;
    draw(commentary, "14px", "#9c3326", "right", 25);
  }
  y = height - 34;
  draw(["2025级15班 · 班级史记"], "13px", "#59616c", "center", 18);
  return new Promise((resolve, reject) => canvas.toBlob((blob) => {
    if (blob) resolve(blob); else reject(new Error("PNG unavailable"));
  }, "image/png"));
}

export function ShareRecord({ recordId }: { recordId: number }) {
  const active = useRef<AbortController | null>(null);
  const [status, setStatus] = useState("");
  const [error, setError] = useState(false);
  const [working, setWorking] = useState(false);
  useEffect(() => () => { active.current?.abort(); active.current = null; }, [recordId]);

  async function save() {
    if (active.current || !Number.isSafeInteger(recordId) || recordId < 1) return;
    const request = new AbortController();
    active.current = request;
    setWorking(true); setStatus(""); setError(false);
    try {
      const base = "/api/records/" + recordId;
      const parent = await anonymous.request(base, parentSchema, { signal: request.signal });
      if (parent.id !== recordId || parent.status !== "approved" || parent.access_level !== 0) {
        throw new Error("record not public");
      }
      const versions = await anonymous.request(base + "/versions", versionSchema, { signal: request.signal });
      const published = versions.filter((version) =>
        version.record_id === recordId && version.status === "published" && version.access_level === 0);
      const selected = published.find((version) => version.is_default) ?? published[0];
      if (!selected) throw new Error("version not public");
      const png = await render({
        title: parent.title, date: calendarDateLabel(parent.date ?? "") ?? "",
        grade: parent.grade ?? "", body: selected.body ?? "", commentary: selected.commentary ?? "",
      });
      if (request.signal.aborted) return;
      const url = URL.createObjectURL(png);
      const link = document.createElement("a");
      link.href = url;
      link.download = (Array.from(parent.title).slice(0, 60).join("").replace(/[\\/\u0000-\u001f\u007f:*?"<>|]/g, "_").trim() || "史事") + "_史记分享.png";
      document.body.append(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      setStatus("已生成公开版分享卡片并请求下载。");
    } catch {
      if (!request.signal.aborted) {
        setError(true);
        setStatus("无法生成分享卡片。请确认该史事仍有公开的已发布版本，或稍后重试。");
      }
    } finally {
      if (active.current === request) { active.current = null; setWorking(false); }
    }
  }

  return <div className="archive-share">
    <Button variant="outline" type="button" disabled={working} onClick={() => { void save(); }}>
      {working ? "正在核对并生成…" : <><Download size={16} aria-hidden="true" /> 分享此篇（下载图片）</>}
    </Button>
    {status && <p role={error ? "alert" : "status"}>{status}</p>}
  </div>;
}
