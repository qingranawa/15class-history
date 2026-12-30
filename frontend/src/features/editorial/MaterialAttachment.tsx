import { useRef, useState } from "react";
import { z } from "zod";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/controls";
import { useEditor, useEditorQuery } from "./lifecycle";

const meta = z.object({
  open: z.boolean(),
  max_bytes: z.number(),
  retention_days: z.number(),
  removable: z.boolean(),
  revision: z.number(),
  attachment: z
    .object({
      size: z.number(),
      expires_at: z.string(),
      downloadable: z.boolean(),
    })
    .nullable(),
});
const content = z.object({
  name: z.string(),
  mime: z.literal("text/plain"),
  data_base64: z.string(),
});
export function MaterialAttachment({ id }: { id: number }) {
  const { read, write, runPending } = useEditor();
  const path = "/api/materials/" + id + "/attachment";
  const result = useEditorQuery(
    ["material-attachment", id],
    path,
    meta,
    true,
    0,
  );
  const [file, setFile] = useState<File>();
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const lock = useRef(false);
  const data = result.data;
  async function operation(fn: () => Promise<void>) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setMessage("");
    try {
      await fn();
    } catch {
      setMessage("操作未确认成功，请刷新核对或重试。");
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  async function upload() {
    if (!file || !data?.open || file.size < 1 || file.size > data.max_bytes) {
      setMessage("请选择限额内的 UTF-8 .txt 纯文本。");
      return;
    }
    await operation(async () => {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const raw = btoa(
        Array.from(bytes, (x) => String.fromCharCode(x)).join(""),
      );
      await write(
        path,
        "POST",
        { name: file.name, mime: "text/plain", data_base64: raw },
        data.revision,
      );
      setFile(undefined);
      if (input.current) input.current.value = "";
      setMessage("文本附件已保存。");
    });
  }
  async function download() {
    await operation(async () => {
      const item = await runPending(() => read(path + "/content", content));
      const bytes = Uint8Array.from(atob(item.data_base64), (x) =>
        x.charCodeAt(0),
      );
      const url = URL.createObjectURL(
        new Blob([bytes], { type: "text/plain;charset=utf-8" }),
      );
      const a = document.createElement("a");
      a.href = url;
      a.download = item.name;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    });
  }
  if (!data) return null;
  return (
    <section aria-label="受控文本附件" className="material-preview__content">
      <h3>受控文本附件</h3>
      {data.attachment ? (
        <>
          <p>
            {data.attachment.size} 字节；到期：{data.attachment.expires_at}{" "}
            UTC。
          </p>
          {!data.attachment.downloadable && <p>附件当前不可下载。</p>}
          {data.attachment.downloadable && (
            <Button
              variant="outline"
              type="button"
              disabled={busy}
              onClick={() => void download()}
            >
              下载文本附件
            </Button>
          )}
          {data.removable && (
            <Button
              variant="outline"
              type="button"
              disabled={busy}
              onClick={() => {
                if (window.confirm("确认移除该文本附件？"))
                  void operation(() =>
                    write(path, "DELETE", undefined, data.revision),
                  );
              }}
            >
              移除附件
            </Button>
          )}
        </>
      ) : data.open ? (
        <>
          <p>
            仅支持 UTF-8 .txt；上限 {data.max_bytes} 字节，到期{" "}
            {data.retention_days} 天。请勿提交与编纂无关的个人信息。暂不支持
            PDF、图片或其他文件上传。
          </p>
          <Input
            ref={input}
            aria-label="选择文本附件"
            type="file"
            accept=".txt,text/plain"
            disabled={busy}
            onChange={(e) => setFile(e.target.files?.[0])}
          />
          <Button
            type="button"
            disabled={!file || busy || result.isFetching}
            onClick={() => void upload()}
          >
            上传文本附件
          </Button>
        </>
      ) : (
        <p>受控文本上传尚未开放，仍可登记正文或外部附件链接。</p>
      )}
      <p role="status">{busy ? "正在处理…" : message}</p>
    </section>
  );
}
