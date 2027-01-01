import { createContext, useContext, useRef, useState } from "react";
import { z } from "zod";
import { ApiError } from "@/api/client";
import { Button } from "@/components/ui/button";
import { FieldSelect } from "@/components/ui/select";
import { EditorialInputError, roleAtLeast, useEditor } from "./lifecycle";
const id = z.number().int().positive();
const revision = z.number().int().nonnegative();
const recordSchema = z.object({
  id,
  revision,
  author_id: id.nullable(),
  access_level: z.number().int().min(0).max(6),
  title: z.string(),
  grade: z.string(),
  type: z.enum(["zhengshi", "waishi", "xishi"]),
  status: z.string(),
  date: z.string().nullish(),
  author_name: z.string().nullish(),
  content: z.string().nullish(),
  review_comment: z.string().nullish(),
  publication_separated: z.boolean().optional(),
  publication_review: z
    .object({
      reviewer_id: id,
      review_revision: revision,
      major_dispute: z.boolean(),
      can_publish: z.boolean(),
    })
    .nullish(),
  related_character_ids: z.union([z.string(), z.array(id)]).nullish(),
});
export const recordsSchema = z.array(recordSchema);
const flag = z.union([z.boolean(), z.literal(0), z.literal(1)]);
export const versionsSchema = z.array(
  z.object({
    id,
    revision,
    record_id: id,
    is_original: flag,
    is_default: flag,
    default_revision: revision.nullish(),
    access_level: z.number().int().min(0).max(6),
    sort_order: z.number().int(),
    status: z.enum(["draft", "published", "withdrawn"]),
    name: z.string(),
    body: z.string().nullish(),
    notes: z.string().nullish(),
    commentary: z.string().nullish(),
  }),
);
export type RecordRow = z.infer<typeof recordSchema>;
export type Version = z.infer<typeof versionsSchema>[number];
export type Mode = "drafts" | "review" | "published" | "all";
export const typeNames = { zhengshi: "正史", waishi: "外史", xishi: "戏史" };
export const statuses: Record<string, string> = {
  draft: "草稿",
  rejected: "已驳回",
  pending_review: "待审核",
  approved: "已发布",
  published: "已发布",
  withdrawn: "已撤回",
};
export function awaitingPublication(row: RecordRow) {
  return (
    row.status === "pending_review" &&
    !!row.publication_review &&
    row.publication_review.review_revision === row.revision
  );
}
export function recordStatusLabel(row: RecordRow) {
  return awaitingPublication(row)
    ? "审核通过 · 待正式收录"
    : (statuses[row.status] ?? row.status);
}
export const get = (data: FormData, key: string) => String(data.get(key) ?? "");
export const bool = (data: FormData, key: string) => data.has(key);

// Existing-record writes may finish after the user selects a different editor.
// A new draft has no existing record to retire or refresh.
export const RecordSelection = createContext<{
  isCurrent(): boolean;
  retire(): void;
} | null>(null);

export function useSave(
  after: () => Promise<unknown>,
  retryable = false,
  handleDenied?: (error: unknown) => boolean,
) {
  const {
    confirmDiscard,
    refreshQueries,
    runPending,
    beginFormSave,
    hasNewerFormChanges,
  } = useEditor();
  const selection = useContext(RecordSelection);
  const [status, setStatus] = useState<
    "idle" | "busy" | "conflict" | "failed" | "saved"
  >("idle");
  const [reason, setReason] = useState("");
  const lock = useRef(false);
  async function run(change: () => Promise<void>) {
    if (lock.current || status === "busy" || status === "conflict") return;
    lock.current = true;
    const submitted = beginFormSave();
    setStatus("busy");
    try {
      await runPending(async () => {
        try {
          await change();
        } catch (error) {
          if (handleDenied?.(error)) {
            setStatus("idle");
            return;
          }
          if (
            !retryable &&
            selection &&
            error instanceof ApiError &&
            (error.status === 403 || error.status === 404)
          ) {
            selection.retire();
            return;
          }
          const conflict =
            error instanceof ApiError && [409, 412, 428].includes(error.status);
          setReason(
            error instanceof ApiError && [401, 403, 404].includes(error.status)
              ? "当前账户不能完成此操作，或记录已不可访问。"
              : error instanceof EditorialInputError
                ? error.message
                : error instanceof ApiError &&
                    error.currentRevision === undefined &&
                    error.message
                  ? error.message
                  : conflict
                    ? "服务器的数据可能已变化。请保留草稿，重新读取后核对；没有自动重试。"
                    : "请求未确认。请先重新读取核对服务器结果，再决定是否重试。",
          );
          setStatus(conflict ? "conflict" : "failed");
          return;
        }
        if (hasNewerFormChanges(submitted)) {
          setReason(
            "提交时的内容已保存，后续修改仍保留。请核对最新修订后继续。",
          );
          setStatus("failed");
          return;
        }
        // The server write and its cache invalidation already completed. Do not
        // clear another editor's dirty state or explicitly refresh for this view.
        if (selection && !selection.isCurrent()) {
          refreshQueries();
          return;
        }
        try {
          await after();
          if (hasNewerFormChanges(submitted)) {
            setReason("提交时的内容已保存，后续修改仍待核对。");
            setStatus("failed");
          } else setStatus("saved");
        } catch {
          setReason("保存已返回成功，但列表未能更新，请重新读取。");
          setStatus("failed");
        }
      });
    } finally {
      lock.current = false;
    }
  }
  function reload() {
    if (lock.current || !confirmDiscard(true)) return;
    lock.current = true;
    void runPending(after)
      .then(
        () => setStatus("idle"),
        () => undefined,
      )
      .finally(() => {
        lock.current = false;
      });
  }
  return {
    run,
    busy: status === "busy",
    blocked:
      status === "busy" ||
      status === "conflict" ||
      (!retryable && status === "failed"),
    note:
      status === "conflict" || status === "failed" ? (
        <p role="alert">
          {reason}{" "}
          <Button variant="unstyled" type="button" onClick={reload}>
            重新读取
          </Button>
        </p>
      ) : status === "busy" ? (
        <p role="status">正在保存…</p>
      ) : status === "saved" ? (
        <p role="status">已保存。</p>
      ) : null,
  };
}

export function Levels({
  name = "level",
  min = 0,
  max,
  value,
}: {
  name?: string;
  min?: number;
  max: number;
  value: number;
}) {
  const [selected, setSelected] = useState(String(value));
  const { markDirty } = useEditor();
  return (
    <div className="ui-form-field">
      <span>访问等级</span>
      <FieldSelect
        label="访问等级"
        name={name}
        value={selected}
        onChange={(next) => {
          setSelected(next);
          markDirty();
        }}
        options={Array.from(
          { length: max - min + 1 },
          (_, n) => [String(min + n), `Lv.${min + n}`] as const,
        )}
      />
    </div>
  );
}

export function canEditRecord(
  row: RecordRow,
  identity: ReturnType<typeof useEditor>["identity"],
) {
  return (
    roleAtLeast(identity.role, "SupervisorGeneral") ||
    (roleAtLeast(identity.role, "DraftWriter") &&
      identity.role !== "Reviewer" &&
      row.author_id === identity.id &&
      (row.status === "draft" || row.status === "rejected"))
  );
}
