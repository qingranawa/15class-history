import { useEffect, useRef, useState } from "react";
import { z } from "zod/mini";
import { createApiClient } from "@/api/client";
import { calendarDateLabel } from "./model";
import { Download } from "lucide-react";
import "./archive-share.css";

import { Button } from "@/components/ui/button";

const anonymous = createApiClient({
  fetcher: (path, init) => fetch(path, { ...init, credentials: "omit" }),
});
const parentSchema = z.object({
  id: z.int().check(z.positive()),
  status: z.string(),
  access_level: z.number(),
  type: z.enum(["zhengshi", "waishi", "xishi"]),
  title: z.string().check(z.minLength(1)),
  date: z.nullish(z.string()),
  grade: z.nullish(z.string()),
});
const versionSchema = z.array(
  z.object({
    record_id: z.int().check(z.positive()),
    status: z.string(),
    access_level: z.number(),
    is_default: z.union([z.boolean(), z.literal(0), z.literal(1)]),
    body: z.nullish(z.string()),
    notes: z.nullish(z.string()),
    commentary: z.nullish(z.string()),
  }),
);

export function ShareRecord({ recordId }: { recordId: number }) {
  const active = useRef<AbortController | null>(null);
  const [status, setStatus] = useState("");
  const [error, setError] = useState(false);
  const [working, setWorking] = useState(false);
  useEffect(
    () => () => {
      active.current?.abort();
      active.current = null;
    },
    [recordId],
  );

  async function save() {
    if (active.current || !Number.isSafeInteger(recordId) || recordId < 1)
      return;
    const request = new AbortController();
    active.current = request;
    setWorking(true);
    setStatus("");
    setError(false);
    try {
      const base = "/api/records/" + recordId;
      const parent = await anonymous.request(base, parentSchema, {
        signal: request.signal,
      });
      if (
        parent.id !== recordId ||
        parent.status !== "approved" ||
        parent.access_level !== 0
      ) {
        throw new Error("record not public");
      }
      const versions = await anonymous.request(
        base + "/versions",
        versionSchema,
        { signal: request.signal },
      );
      const published = versions.filter(
        (version) =>
          version.record_id === recordId &&
          version.status === "published" &&
          version.access_level === 0,
      );
      const selected =
        published.find((version) => version.is_default) ?? published[0];
      if (!selected) throw new Error("version not public");
      const filename =
        (Array.from(parent.title)
          .slice(0, 60)
          .join("")
          .replace(/[\\/\u0000-\u001f\u007f:*?"<>|]/g, "_")
          .trim() || "史事") + "_史记分享";
      if (request.signal.aborted) return;
      const { renderSharePage } = await import("./share-page");
      if (request.signal.aborted) return;
      const result = await renderSharePage(
        {
          id: parent.id,
          type: parent.type,
          title: parent.title,
          date: calendarDateLabel(parent.date ?? "") ?? "",
          grade: parent.grade ?? "",
          body: selected.body ?? "",
          commentary: selected.commentary ?? "",
          notes: selected.notes ?? "",
        },
        filename,
        request.signal,
      );
      if (request.signal.aborted) return;
      const url = URL.createObjectURL(result.blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = filename + result.extension;
      document.body.append(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      setStatus(
        result.pages === 1
          ? "已生成公开版分享卡片并请求下载。"
          : `已生成完整公开版史页，共 ${result.pages} 张 PNG，已请求下载 ZIP。`,
      );
    } catch {
      if (!request.signal.aborted) {
        setError(true);
        setStatus(
          "无法生成分享卡片。请确认该史事仍有公开的已发布版本，或稍后重试。",
        );
      }
    } finally {
      if (active.current === request) {
        active.current = null;
        setWorking(false);
      }
    }
  }

  return (
    <div className="archive-share">
      <Button
        variant="outline"
        type="button"
        disabled={working}
        onClick={() => {
          void save();
        }}
      >
        {working ? (
          "正在核对并生成…"
        ) : (
          <>
            <Download size={16} aria-hidden="true" /> 分享此篇（下载图片）
          </>
        )}
      </Button>
      {status && <p role={error ? "alert" : "status"}>{status}</p>}
    </div>
  );
}
