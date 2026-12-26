import {
  createContext,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";
import { useQueryClient } from "@tanstack/react-query";
import { z } from "zod";
import { ApiError } from "@/api/client";
import { LEGACY_GRADES } from "@/app/legacy-routing";
import { ErrorState, LoadingState } from "@/components/ui/states";
import { TablePageSkeleton } from "@/components/ui/page-skeletons";
import { recordManagementLevel } from "@/session/committee-roles";
import {
  EditorQueryState,
  personChoices,
  queryData,
  roleAtLeast,
  useEditor,
  useEditorQuery,
} from "./lifecycle";
import { AssociationPicker, formIds } from "./SectionForms";
import { ids } from "./section-editor-data";
import { FieldSelect } from "@/components/ui/select";
import { ChevronDown, Pencil, Redo2, Undo2 } from "lucide-react";
import { RecordText } from "@/features/records/RecordText";

import {
  Checkbox,
  Input,
  NumberInput,
  Select,
  Textarea,
} from "@/components/ui/controls";

import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import {
  RecordRelationChooser,
  RecordRelationEditor,
} from "./RecordRelationEditor";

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
  related_character_ids: z.union([z.string(), z.array(id)]).nullish(),
});
const recordsSchema = z.array(recordSchema);
const flag = z.union([z.boolean(), z.literal(0), z.literal(1)]);
const versionsSchema = z.array(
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
type RecordRow = z.infer<typeof recordSchema>;
type Version = z.infer<typeof versionsSchema>[number];
type Mode = "drafts" | "review" | "published" | "all";
type EditorTarget = "original" | "new-version" | number;
const typeNames = { zhengshi: "正史", waishi: "外史", xishi: "戏史" };
const statuses: Record<string, string> = {
  draft: "草稿",
  rejected: "已驳回",
  pending_review: "待审核",
  approved: "已发布",
  published: "已发布",
  withdrawn: "已撤回",
};
// The list API already supplies the viewer-authorized reading version.
function recordExcerpt(content: string | null | undefined) {
  const plain = (content ?? "")
    .replace(/\[(?:\/?)(?:b|l|=|poem)\]/g, "")
    .replace(/\[([^\[\]\r\n]+)\]\(([^)\r\n]*)\)/g, "$1")
    .replace(/\*\*([^*\r\n]+)\*\*|`([^`\r\n]+)`/g, "$1$2")
    .replace(/\s+/g, " ")
    .trim();
  const characters = Array.from(plain);
  return characters.length > 200
    ? characters.slice(0, 200).join("") + "…"
    : plain;
}
const get = (data: FormData, key: string) => String(data.get(key) ?? "");
const bool = (data: FormData, key: string) => data.has(key);

// Existing-record writes may finish after the user selects a different editor.
// A new draft has no existing record to retire or refresh.
const RecordSelection = createContext<{
  isCurrent(): boolean;
  retire(): void;
} | null>(null);

function useSave(after: () => Promise<unknown>, retryable = false) {
  const { confirmDiscard, refreshQueries } = useEditor();
  const selection = useContext(RecordSelection);
  const [status, setStatus] = useState<
    "idle" | "busy" | "conflict" | "failed" | "saved"
  >("idle");
  const [reason, setReason] = useState("");
  async function run(change: () => Promise<void>) {
    if (status === "busy" || status === "conflict") return;
    setStatus("busy");
    try {
      await change();
    } catch (error) {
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
    // The server write and its cache invalidation already completed. Do not
    // clear another editor's dirty state or explicitly refresh for this view.
    if (selection && !selection.isCurrent()) {
      refreshQueries();
      return;
    }
    setStatus("saved");
    try {
      await after();
    } catch {
      setReason("保存已返回成功，但列表未能更新，请重新读取。");
      setStatus("failed");
    }
  }
  function reload() {
    if (!confirmDiscard()) return;
    void after().then(
      () => {
        setStatus("idle");
      },
      () => undefined,
    );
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

function Levels({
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

function formatChineseDate(value: string) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  return match
    ? `${match[1]}年${Number(match[2])}月${Number(match[3])}日`
    : "";
}

function parseChineseDate(value: string): string | null {
  const normalized = value.trim();
  if (!normalized) return "";
  const match = /^(\d{4})年(\d{1,2})月(\d{1,2})日$/.exec(normalized);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const parsed = new Date(0);
  parsed.setUTCFullYear(year, month - 1, day);
  if (!year || parsed.getUTCFullYear() !== year || parsed.getUTCMonth() !== month - 1 || parsed.getUTCDate() !== day) return null;
  return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

function RecordForm({
  record,
  original,
  finish,
  relation,
  cancel,
}: {
  record?: RecordRow;
  original?: Version;
  finish: () => Promise<unknown>;
  relation?: { editor: ReactNode; saveRelations: () => Promise<void> };
  cancel?: () => void;
}) {
  const {
    identity,
    write,
    clearDirty,
    markDirty,
    refreshQueries,
    confirmDiscard,
  } = useEditor();
  const [recordSaved, setRecordSaved] = useState(false);
  const savedRef = useRef(false);
  const save = useSave(async () => {
    clearDirty();
    await finish();
    refreshQueries();
  }, !!relation);
  const canSetLevel = roleAtLeast(identity.role, "SupervisorGeneral");
  const people = useEditorQuery(
    ["record-people"],
    "/api/characters",
    personChoices,
  );
  const rawPeople = record?.related_character_ids;
  const [manual, setManual] = useState(
    Array.isArray(rawPeople) ||
      (typeof rawPeople === "string" && rawPeople.trim().startsWith("[")),
  );
  const [category, setCategory] = useState(record?.type ?? "zhengshi");
  const [body, setBody] = useState(original?.body ?? "");
  const [pastBodies, setPastBodies] = useState<string[]>([]);
  const [futureBodies, setFutureBodies] = useState<string[]>([]);
  const date = record?.date?.slice(0, 10) ?? "";
  const [dateLabel, setDateLabel] = useState(() => formatChineseDate(date));
  const formRef = useRef<HTMLFormElement>(null);
  const parsedDate = parseChineseDate(dateLabel);

  useEffect(() => {
    const dialog = formRef.current?.closest("dialog");
    const viewport = window.visualViewport;
    if (!dialog || !viewport) return;
    const updateViewport = () => {
      dialog.style.setProperty("--editor-visual-height", `${viewport.height}px`);
      dialog.style.setProperty("--editor-visual-top", `${viewport.offsetTop}px`);
    };
    updateViewport();
    viewport.addEventListener("resize", updateViewport);
    return () => {
      viewport.removeEventListener("resize", updateViewport);
      dialog.style.removeProperty("--editor-visual-height");
      dialog.style.removeProperty("--editor-visual-top");
    };
  }, []);
  function changeBody(next: string) {
    if (next === body) return;
    setPastBodies((past) => [...past.slice(-49), body]);
    setFutureBodies([]);
    setBody(next);
    markDirty();
  }
  function undoBody() {
    const previous = pastBodies.at(-1);
    if (previous === undefined) return;
    setFutureBodies((future) => [...future, body]);
    setPastBodies((past) => past.slice(0, -1));
    setBody(previous);
    markDirty();
  }
  function redoBody() {
    const next = futureBodies.at(-1);
    if (next === undefined) return;
    setPastBodies((past) => [...past, body]);
    setFutureBodies((future) => future.slice(0, -1));
    setBody(next);
    markDirty();
  }
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    if (parsedDate === null) {
      const field = event.currentTarget.querySelector<HTMLInputElement>("[name=date]");
      field?.setCustomValidity("请输入有效日期，格式为 YYYY年M月D日。");
      field?.reportValidity();
      return;
    }
    const payload = {
      title: get(data, "title").trim(),
      grade: get(data, "grade"),
      type: category,
      date: parsedDate,
      content: get(data, "body"),
      notes: get(data, "notes"),
      honorific: get(data, "commentary"),
      ...(canSetLevel ? { accessLevel: Number(get(data, "level")) } : {}),
      ...(record
        ? {
            related_character_ids: manual
              ? formIds(data, "RelatedCharacterIds")
              : null,
          }
        : {}),
      ...(!record && bool(data, "submitReview")
        ? { status: "pending_review" }
        : {}),
    };
    if (!savedRef.current && (!payload.title || !payload.content.trim()))
      return;
    void save.run(async () => {
      if (!savedRef.current) {
        await write(
          record ? `/api/records/${record.id}` : "/api/records",
          record ? "PUT" : "POST",
          payload,
          record?.revision,
          !!relation,
        );
        if (relation) {
          savedRef.current = true;
          setRecordSaved(true);
          markDirty();
        }
      }
      if (relation) await relation.saveRelations();
    });
  }
  return (
    <form ref={formRef} className="editorial-form" onSubmit={submit}>
      <fieldset disabled={save.blocked || recordSaved}>
        <section className="editorial-form__section">
          <h3>基本信息</h3>
          <label>
            标题
            <Input name="title" required defaultValue={record?.title ?? ""} />
          </label>
          <label>
            学期
            <Select name="grade" defaultValue={record?.grade ?? "七下"}>
              {LEGACY_GRADES.map((grade) => (
                <option key={grade}>{grade}</option>
              ))}
            </Select>
          </label>
          <div className="ui-form-field">
            <span>史事栏目</span>
            <FieldSelect
              label="史事栏目"
              value={category}
              onChange={(value) => {
                setCategory(value as RecordRow["type"]);
                markDirty();
              }}
              options={Object.entries(typeNames)}
            />
          </div>
          <label>
            日期
            <Input
                name="date"
                type="text"
                inputMode="numeric"
                autoComplete="off"
                placeholder="2026年5月3日"
                value={dateLabel}
                onChange={(event) => {
                  event.currentTarget.setCustomValidity("");
                  setDateLabel(event.currentTarget.value);
                  markDirty();
                }}
              />
          </label>
        </section>
        <section className="editorial-form__section">
          <h3>正文与史评</h3>
          <label>
            原文正文
            <Textarea
              name="body"
              required
              value={body}
              onChange={(event) => changeBody(event.currentTarget.value)}
            />
          </label>
          <div className="editorial-record-tools">
            <span>{Array.from(body).length.toLocaleString("zh-CN")} 字</span>
            <span className="editorial-record-tools__spacer" />
            <Button
              variant="outline"
              size="sm"
              type="button"
              disabled={!pastBodies.length || save.blocked || recordSaved}
              onClick={undoBody}
              aria-label="撤销正文修改"
            >
              <Undo2 size={16} aria-hidden="true" />
              撤销
            </Button>
            <Button
              variant="outline"
              size="sm"
              type="button"
              disabled={!futureBodies.length || save.blocked || recordSaved}
              onClick={redoBody}
              aria-label="重做正文修改"
            >
              <Redo2 size={16} aria-hidden="true" />
              重做
            </Button>
          </div>
          <section
            className="editorial-record-preview"
            aria-label="正文实时预览"
          >
            <h4>实时预览</h4>
            {body ? (
              <RecordText value={body} />
            ) : (
              <p className="editorial-record-preview__empty">
                正文内容将在这里显示。
              </p>
            )}
          </section>
          <label>
            史评及史称
            <Textarea
              name="commentary"
              defaultValue={original?.commentary ?? ""}
            />
          </label>
          <label>
            注释及史料来源
            <Textarea name="notes" defaultValue={original?.notes ?? ""} />
          </label>
        </section>
        {canSetLevel && (
          <Levels
            max={recordManagementLevel(identity)}
            value={record?.access_level ?? 0}
          />
        )}
        {record && (
          <section className="editorial-form__section">
            <h3>关联人物</h3>
            <div className="ui-form-field">
              <span>人物关联方式</span>
              <FieldSelect
                label="人物关联方式"
                value={manual ? "manual" : "auto"}
                onChange={(value) => {
                  setManual(value === "manual");
                  markDirty();
                }}
                options={[
                  ["auto", "按姓名和别名自动识别"],
                  ["manual", "手动指定人物"],
                ]}
              />
            </div>
            {manual &&
              (people.isSuccess && !people.isFetching ? (
                <AssociationPicker
                  name="RelatedCharacterIds"
                  label="相关人物"
                  initial={ids(rawPeople)}
                  choices={people.data.map((person) => ({
                    id: person.id,
                    label: person.name,
                  }))}
                />
              ) : (
                <EditorQueryState query={people} label="相关人物" />
              ))}
          </section>
        )}
        {!record && (
          <label>
            <Checkbox name="submitReview" />
            创建后直接提交审核
          </label>
        )}
        {relation?.editor}
      </fieldset>
      {recordSaved && !save.busy && (
        <p role="status">史事原文已保存。请确认关联操作结果后继续保存。</p>
      )}
      <div className="editorial-form__actions">
        {save.note}
        {cancel && (
          <Button
            variant="outline"
            type="button"
            disabled={save.busy}
            onClick={() => {
              if (confirmDiscard()) cancel();
            }}
          >
            取消
          </Button>
        )}
        <Button
          variant="default"
          type="submit"
          disabled={
            save.blocked || (manual && (!people.isSuccess || people.isFetching))
          }
        >
          {recordSaved ? "继续保存关联" : record ? "保存史事原文" : "创建稿件"}
        </Button>
      </div>
    </form>
  );
}

function VersionForm({
  row,
  parent,
  finish,
}: {
  row?: Version;
  parent: RecordRow;
  finish: () => Promise<unknown>;
}) {
  const { identity, write, clearDirty } = useEditor();
  const save = useSave(async () => {
    clearDirty();
    return finish();
  });
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const name = get(data, "name").trim();
    const sortOrder = Number(get(data, "sortOrder"));
    if (!name || !Number.isSafeInteger(sortOrder)) return;
    void save.run(() =>
      write(
        row
          ? `/api/record-versions/${row.id}`
          : `/api/records/${parent.id}/versions`,
        row ? "PUT" : "POST",
        {
          name,
          sortOrder,
          body: get(data, "body"),
          notes: get(data, "notes"),
          commentary: get(data, "commentary"),
          accessLevel: Number(get(data, "level")),
          status: get(data, "status"),
        },
        row?.revision,
      ),
    );
  }
  return (
    <form className="editorial-form" onSubmit={submit}>
      <fieldset disabled={save.blocked}>
        <label>
          版本名称
          <Input
            name="name"
            required
            maxLength={100}
            defaultValue={row?.name ?? ""}
          />
        </label>
        <label>
          正文
          <Textarea name="body" defaultValue={row?.body ?? ""} />
        </label>
        <label>
          史评
          <Textarea name="commentary" defaultValue={row?.commentary ?? ""} />
        </label>
        <label>
          注释
          <Textarea name="notes" defaultValue={row?.notes ?? ""} />
        </label>
        <label>
          显示顺序
          <NumberInput
            name="sortOrder"
            required
            defaultValue={row?.sort_order ?? 1}
          />
        </label>
        <Levels
          min={parent.access_level}
          max={recordManagementLevel(identity)}
          value={row?.access_level ?? parent.access_level}
        />
        <label>
          状态
          <Select name="status" defaultValue={row?.status ?? "draft"}>
            <option value="draft">草稿</option>
            <option value="published">发布</option>
            <option value="withdrawn">撤回</option>
          </Select>
        </label>
        <Button variant="unstyled" type="submit">
          {row ? "保存阅读版本" : "添加阅读版本"}
        </Button>
      </fieldset>
      {save.note}
    </form>
  );
}

function VersionCard({
  row,
  parent,
  defaultRevision,
  editable,
  finish,
  edit,
  leaveEditor,
}: {
  row: Version;
  parent: RecordRow;
  defaultRevision: number | undefined;
  editable: boolean;
  finish: () => Promise<unknown>;
  edit: () => void;
  leaveEditor: () => boolean;
}) {
  const { write } = useEditor();
  const save = useSave(finish);
  return (
    <details className="editorial-card">
      <summary>
        {row.name} · {statuses[row.status]} · Lv.{row.access_level}
        {row.is_default ? " · 默认版本" : ""}
      </summary>
      <p className="editorial-prose">{row.body || "暂无正文"}</p>
      {row.commentary && <p className="editorial-prose">{row.commentary}</p>}
      {row.notes && <p className="editorial-prose">{row.notes}</p>}
      {editable && (
        <div className="editorial-actions">
          {!row.is_original && (
            <Button variant="unstyled" type="button" onClick={edit}>
              编辑阅读版本
            </Button>
          )}
          {row.status === "published" &&
            !row.is_default &&
            defaultRevision !== undefined && (
              <Button
                variant="unstyled"
                type="button"
                disabled={save.blocked}
                onClick={() => {
                  if (!leaveEditor()) return;
                  void save.run(() =>
                    write(
                      `/api/records/${parent.id}/default-version`,
                      "PUT",
                      { versionId: row.id, versionRevision: row.revision },
                      defaultRevision,
                    ),
                  );
                }}
              >
                设为默认阅读版本
              </Button>
            )}
          {!row.is_original && (
            <Button
              variant="unstyled"
              type="button"
              disabled={save.blocked}
              onClick={() => {
                if (
                  window.confirm(
                    "确认删除这个阅读版本？若它是默认版本，将恢复原文。",
                  ) &&
                  leaveEditor()
                ) {
                  void save.run(() =>
                    write(
                      `/api/record-versions/${row.id}`,
                      "DELETE",
                      undefined,
                      row.revision,
                    ),
                  );
                }
              }}
            >
              删除阅读版本
            </Button>
          )}
          {save.note}
        </div>
      )}
    </details>
  );
}

function ReviewForm({
  row,
  finish,
}: {
  row: RecordRow;
  finish: () => Promise<unknown>;
}) {
  const { write, clearDirty } = useEditor();
  const save = useSave(async () => {
    clearDirty();
    return finish();
  });
  const [reasonRequired, setReasonRequired] = useState(false);
  function decide(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const submitter = (event.nativeEvent as SubmitEvent).submitter;
    if (!(submitter instanceof HTMLButtonElement)) return;
    const action = submitter.value;
    if (action !== "approve" && action !== "reject") return;
    const comment = get(new FormData(event.currentTarget), "comment").trim();
    if (action === "reject" && !comment) {
      const input = event.currentTarget.elements.namedItem("comment");
      setReasonRequired(true);
      if (input instanceof HTMLTextAreaElement) input.focus();
      return;
    }
    setReasonRequired(false);
    if (action === "approve" && !window.confirm("确认通过审核并发布原文？"))
      return;
    void save.run(() =>
      write(
        `/api/records/${row.id}/review`,
        "POST",
        { action, comment },
        row.revision,
      ),
    );
  }
  return (
    <form className="editorial-form" onSubmit={decide}>
      <fieldset disabled={save.blocked}>
        <label>
          审核意见
          <Textarea
            name="comment"
            aria-invalid={reasonRequired}
            onChange={() => setReasonRequired(false)}
          />
        </label>
        {reasonRequired && <p role="alert">请说明驳回原因。</p>}
        <div className="editorial-actions">
          <Button type="submit" value="approve">
            通过并发布
          </Button>
          <Button variant="outline" type="submit" value="reject">
            驳回并退回
          </Button>
        </div>
      </fieldset>
      {save.note}
    </form>
  );
}

function canEditRecord(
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

function RecordDetails({
  row,
  mode,
  refresh,
  panelId,
  focusHeading,
  close,
  startEditing,
  onSaved,
}: {
  row: RecordRow;
  mode: Mode;
  refresh: () => Promise<unknown>;
  panelId: string;
  focusHeading: (node: HTMLHeadingElement | null) => void;
  close: () => void;
  startEditing: boolean;
  onSaved: () => void;
}) {
  const { identity, write, confirmDiscard } = useEditor();
  const [target, setTarget] = useState<EditorTarget | null>(
    startEditing ? "original" : null,
  );
  const query = useEditorQuery(
    ["record-lifecycle-versions", row.id],
    `/api/records/${row.id}/versions`,
    versionsSchema,
    true,
    0,
  );
  const versionRows = queryData(query);
  const versions = versionRows
    ? versionRows.filter(
        (version) =>
          version.record_id === row.id &&
          version.access_level >= row.access_level &&
          version.access_level <= recordManagementLevel(identity),
      )
    : undefined;
  const original = versions?.find((version) => version.is_original);
  const defaultRevision =
    versions?.find((version) => version.is_default)?.default_revision ??
    undefined;
  const mine = row.author_id === identity.id;
  const writer = roleAtLeast(identity.role, "DraftWriter");
  const supervisor = roleAtLeast(identity.role, "SupervisorGeneral");
  const draft = row.status === "draft" || row.status === "rejected";
  const editable = mode !== "review" && canEditRecord(row, identity);
  const versionEditable = editable;
  const finish = async () => {
    await Promise.all([query.refetch({ throwOnError: true }), refresh()]);
  };
  const save = useSave(refresh);
  const versionEditor = useRef<HTMLElement>(null);
  const versionTrigger = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    if (target !== null && target !== "original") {
      versionEditor.current?.focus({ preventScroll: true });
      versionEditor.current?.scrollIntoView({
        block: "start",
        behavior: "instant",
      });
    } else if (target === null && versionTrigger.current?.isConnected) {
      versionTrigger.current.focus();
      versionTrigger.current = null;
    }
  }, [target]);
  const versionTarget =
    typeof target === "number"
      ? versions?.find(
          (version) => version.id === target && !version.is_original,
        )
      : undefined;
  function activate(next: EditorTarget | null) {
    if (next === target) return true;
    if (!confirmDiscard()) return false;
    if (
      next !== null &&
      next !== "original" &&
      document.activeElement instanceof HTMLElement
    )
      versionTrigger.current = document.activeElement;
    setTarget(next);
    return true;
  }
  function leaveForMutation() {
    if (!confirmDiscard()) return false;
    setTarget(null);
    return true;
  }

  // The all-records Edit action opens only the editor, with no reading panel behind it.
  if (startEditing && mode === "all")
    return (
      <Dialog
        open
        title="编辑史事"
        onOpenChange={(open) => {
          if (!open) close();
        }}
      >
        {query.isError ? (
          <ErrorState
            title="阅读版本加载失败"
            onRetry={() => void query.refetch()}
          />
        ) : !versions ? (
          <LoadingState label="正在读取原文与阅读版本" />
        ) : original && editable ? (
          <RecordRelationEditor recordId={row.id}>
            {(relation) => (
              <RecordForm
                record={row}
                original={original}
                relation={relation}
                cancel={close}
                finish={async () => {
                  onSaved();
                  await refresh();
                }}
              />
            )}
          </RecordRelationEditor>
        ) : (
          <p role="status">没有可编辑的原文。</p>
        )}
      </Dialog>
    );

  return (
    <section
      className="editorial-panel"
      id={panelId}
      aria-labelledby={`${panelId}-title`}
    >
      <h3 ref={focusHeading} id={`${panelId}-title`} tabIndex={-1}>
        {row.title}
      </h3>
      <div className="editorial-actions">
        <Button variant="unstyled" type="button" onClick={close}>
          返回史事列表
        </Button>
        {editable && original && (
          <Button
            variant="outline"
            type="button"
            aria-expanded={target === "original"}
            onClick={() => {
              activate(target === "original" ? null : "original");
            }}
          >
            <Pencil size={16} aria-hidden="true" /> 编辑原文
          </Button>
        )}
      </div>
      {row.review_comment && (
        <p className="editorial-prose">审核意见：{row.review_comment}</p>
      )}
      {query.isError ? (
        <ErrorState
          title="阅读版本加载失败"
          onRetry={() => {
            if (leaveForMutation()) void query.refetch();
          }}
        />
      ) : !versions ? (
        <LoadingState label="正在读取原文与阅读版本" />
      ) : (
        <>
          {original ? (
            <section aria-label="史事原文">
              <h4>史事原文</h4>
              <p className="editorial-prose">{original.body || "暂无正文"}</p>
              {original.commentary && (
                <p className="editorial-prose">{original.commentary}</p>
              )}
              {original.notes && (
                <p className="editorial-prose">{original.notes}</p>
              )}
            </section>
          ) : (
            <p role="status">没有可读取的原文。未开放原文编辑或审核操作。</p>
          )}
          {!target &&
            original &&
            (mode === "review" || mode === "all") &&
            row.status === "pending_review" &&
            roleAtLeast(identity.role, "Reviewer") && (
              <ReviewForm row={row} finish={refresh} />
            )}
          <section aria-label="阅读版本">
            <h4>阅读版本</h4>
            {versions.map((version) => (
              <VersionCard
                key={`${version.id}:${version.revision}`}
                row={version}
                parent={row}
                editable={versionEditable}
                defaultRevision={defaultRevision}
                finish={finish}
                edit={() => {
                  activate(version.id);
                }}
                leaveEditor={leaveForMutation}
              />
            ))}
            {original && versionEditable && (
              <Button
                variant="unstyled"
                type="button"
                aria-expanded={target === "new-version"}
                onClick={() => {
                  activate(target === "new-version" ? null : "new-version");
                }}
              >
                新增阅读版本
              </Button>
            )}
          </section>
          {target === "original" && original && editable && (
            <Dialog
              open
              title="编辑史事"
              onOpenChange={(open) => {
                if (!open && confirmDiscard()) {
                  setTarget(null);
                }
              }}
            >
              <RecordRelationEditor recordId={row.id}>
                {(relation) => (
                  <RecordForm
                    record={row}
                    original={original}
                    relation={relation}
                    cancel={() => setTarget(null)}
                    finish={async () => {
                      onSaved();
                      setTarget(null);
                      await finish();
                    }}
                  />
                )}
              </RecordRelationEditor>
            </Dialog>
          )}
          {target && target !== "original" && (
            <section
              ref={versionEditor}
              tabIndex={-1}
              aria-label="当前编辑表单"
            >
              <Button
                variant="unstyled"
                type="button"
                onClick={() => {
                  activate(null);
                }}
              >
                关闭当前编辑
              </Button>
              {target === "new-version" && original && versionEditable && (
                <VersionForm parent={row} finish={finish} />
              )}
              {versionTarget && versionEditable && (
                <VersionForm
                  key={`${versionTarget.id}:${versionTarget.revision}`}
                  row={versionTarget}
                  parent={row}
                  finish={finish}
                />
              )}
            </section>
          )}
          {original && mine && writer && draft && (
            <Button
              variant="unstyled"
              type="button"
              disabled={save.blocked}
              onClick={() => {
                if (
                  window.confirm("确认提交此稿件审核？") &&
                  leaveForMutation()
                ) {
                  void save.run(() =>
                    write(
                      `/api/records/${row.id}/submit-review`,
                      "POST",
                      undefined,
                      row.revision,
                    ),
                  );
                }
              }}
            >
              提交审核
            </Button>
          )}
        </>
      )}
      {supervisor && mode !== "review" && (
        <Button
          variant="unstyled"
          type="button"
          disabled={save.blocked}
          onClick={() => {
            if (
              window.confirm("确认删除此史事及其阅读版本？此操作不可撤销。") &&
              leaveForMutation()
            ) {
              void save.run(() =>
                write(
                  `/api/records/${row.id}`,
                  "DELETE",
                  undefined,
                  row.revision,
                ),
              );
            }
          }}
        >
          删除史事
        </Button>
      )}
      {save.note}
    </section>
  );
}

const headings: Record<Mode, string> = {
  drafts: "草稿与退回稿件",
  review: "稿件审核",
  published: "已发布史事",
  all: "全部史事",
};

function RelationOnlyForm({
  saveRelations,
  editor,
  close,
}: {
  saveRelations: () => Promise<void>;
  editor: ReactNode;
  close: () => void;
}) {
  const { clearDirty, refreshQueries, markDirty } = useEditor();
  const save = useSave(async () => {
    clearDirty();
    refreshQueries();
    close();
  }, true);
  return (
    <form
      className="editorial-form"
      onSubmit={(event) => {
        event.preventDefault();
        markDirty();
        void save.run(saveRelations);
      }}
    >
      <fieldset disabled={save.busy || save.blocked}>
        {editor}
        <Button type="submit" variant="outline">
          保存关联
        </Button>
      </fieldset>
      {save.note}
    </form>
  );
}

export function RecordWorkspace({
  mode,
  initialCreate = false,
  initialStatus,
  initialRecordId,
}: {
  mode: Mode;
  initialCreate?: boolean;
  initialStatus?: "approved" | undefined;
  initialRecordId?: number | undefined;
}) {
  const { identity, epoch, confirmDiscard, clearDirty, refreshQueries } =
    useEditor();
  const queryClient = useQueryClient();
  const [unavailable, setUnavailable] = useState(false);
  // Each selection has its own lease, even when re-opening the same record.
  const [selection, setSelection] = useState<{
    id: number;
    edit: boolean;
  } | null>(
    initialRecordId && initialRecordId > 0
      ? { id: initialRecordId, edit: true }
      : null,
  );
  const current = useRef<typeof selection>(selection);
  const list = useRef<HTMLUListElement>(null);
  const focusOnOpen = useRef(selection !== null && !selection.edit);
  const panelId = useId();
  const activeId = selection?.id;
  const compactList = mode === "all" || mode === "review";
  useLayoutEffect(() => {
    current.current = selection;
    return () => {
      current.current = null;
    };
  }, [selection]);
  function select(id: number | null, edit = false) {
    const next = id === null ? null : { id, edit };
    current.current = next;
    focusOnOpen.current = next !== null && !(compactList && edit);
    setSelection(next);
    setUnavailable(false);
  }
  const [creating, setCreating] = useState(initialCreate && mode === "drafts");
  const [choosingRelation, setChoosingRelation] = useState(false);
  const [filter, setFilter] = useState(
    mode === "all" ? (initialStatus ?? "") : "",
  );
  const allowed = roleAtLeast(
    identity.role,
    mode === "all"
      ? "SupervisorGeneral"
      : mode === "drafts"
        ? "DraftWriter"
        : "Reviewer",
  );
  const status =
    mode === "review"
      ? "pending_review"
      : mode === "published"
        ? "approved"
        : filter;
  const query = useEditorQuery(
    ["record-lifecycle", mode, status],
    `/api/records${status ? `?status=${status}` : ""}`,
    recordsSchema,
    allowed,
  );
  const recordRows = queryData(query);
  const rows = recordRows
    ? recordRows.filter(
        (row) =>
          row.access_level <= recordManagementLevel(identity) &&
          (status
            ? row.status === status
            : mode === "all"
              ? ["draft", "rejected", "pending_review", "approved"].includes(
                  row.status,
                )
              : row.status === "draft" || row.status === "rejected") &&
          (mode !== "drafts" ||
            identity.role !== "DraftWriter" ||
            row.author_id === identity.id),
      )
    : undefined;
  const refresh = () => query.refetch({ throwOnError: true });
  if (!allowed) return <p role="status">当前账户不能进入此工作区。</p>;
  // Filtering or retrying replaces a selected record, but leaves the separate new draft mounted.
  const canRefreshList = () => creating || confirmDiscard();
  function isCurrent() {
    return selection !== null && current.current === selection;
  }
  function focusHeading(node: HTMLHeadingElement | null) {
    // Focus only for an explicit open, not on polling, revalidation or Retry.
    if (!node || !focusOnOpen.current) return;
    focusOnOpen.current = false;
    node.focus({ preventScroll: true });
    node.scrollIntoView({ block: "center", behavior: "instant" });
  }
  function closeDetails() {
    if (!confirmDiscard()) return;
    const trigger = list.current?.querySelector<HTMLButtonElement>(
      compactList && selection?.edit
        ? `[data-record-edit-trigger="${activeId}"]`
        : `[data-record-trigger="${activeId}"]`,
    );
    select(null);
    trigger?.focus();
  }
  function retire() {
    if (!isCurrent()) return;
    void queryClient.invalidateQueries({
      queryKey: [
        "editor",
        identity.id,
        epoch,
        "record-lifecycle-versions",
        activeId,
      ],
      refetchType: "none",
    });
    clearDirty();
    select(null);
    setUnavailable(true);
    void query.refetch();
  }
  let items: ReactNode;
  if (query.isError)
    items = (
      <ErrorState
        title="稿件加载失败"
        onRetry={() => {
          if (canRefreshList()) void query.refetch();
        }}
      />
    );
  else if (!rows)
    items = (
      <TablePageSkeleton
        rows={5}
        label="正在读取稿件"
        className="page-skeleton--editorial-records"
      />
    );
  else if (!rows.length) items = <p>暂无稿件。</p>;
  else
    items = (
      <ul ref={list} className="editorial-list">
        {rows.map((row) => (
          <li
            key={row.id}
            className={
              compactList
                ? "editorial-card editorial-card--management"
                : "editorial-card"
            }
            data-expanded={
              row.id === activeId && !selection?.edit ? "true" : undefined
            }
          >
            <Button
              variant="unstyled"
              type="button"
              data-record-trigger={row.id}
              className={compactList ? "editorial-management-title" : undefined}
              aria-pressed={
                row.id === activeId && !(compactList && selection?.edit)
              }
              aria-controls={
                row.id === activeId && !(compactList && selection?.edit)
                  ? panelId
                  : undefined
              }
              onClick={() => {
                if (!confirmDiscard()) return;
                setCreating(false);
                select(row.id === activeId ? null : row.id);
              }}
            >
              {compactList && <ChevronDown size={16} aria-hidden="true" />}
              {row.title}
              {mode === "review" && (
                <span
                  className="editorial-management-review-hint"
                  aria-hidden="true"
                >
                  预览审核
                </span>
              )}
            </Button>
            <p
              className={compactList ? "editorial-management-meta" : undefined}
            >
              {row.grade} · {typeNames[row.type]} · {statuses[row.status]} · Lv.
              {row.access_level}
              {row.author_name ? ` · ${row.author_name}` : ""}
              {compactList && row.date ? ` · ${row.date}` : ""}
            </p>
            {compactList && (
              <p className="editorial-management-excerpt">
                {recordExcerpt(row.content) || "暂无可预览正文"}
              </p>
            )}
            <div
              className={
                compactList ? "editorial-management-actions" : "contents"
              }
            >
              {mode !== "review" && canEditRecord(row, identity) && (
                <Button
                  variant="outline"
                  size="sm"
                  type="button"
                  aria-label={`编辑史事：${row.title}`}
                  data-record-edit-trigger={row.id}
                  onClick={() => {
                    if (!confirmDiscard()) return;
                    setCreating(false);
                    select(row.id, true);
                  }}
                >
                  <Pencil size={16} aria-hidden="true" /> 编辑
                </Button>
              )}
            </div>
            {row.id === activeId && (
              <RecordSelection.Provider value={{ isCurrent, retire }}>
                <RecordDetails
                  key={`${row.revision}:${selection?.edit ? "edit" : "view"}`}
                  row={row}
                  mode={mode}
                  refresh={refresh}
                  startEditing={!!selection?.edit}
                  panelId={panelId}
                  focusHeading={focusHeading}
                  close={closeDetails}
                  onSaved={() => {
                    if (isCurrent()) {
                      if (compactList && selection?.edit) {
                        closeDetails();
                        return;
                      }
                      const next = { id: row.id, edit: false };
                      current.current = next;
                      setSelection(next);
                    }
                  }}
                />
              </RecordSelection.Provider>
            )}
          </li>
        ))}
      </ul>
    );
  return (
    <div className="editorial-panel">
      <h2>{headings[mode]}</h2>
      {mode === "drafts" && (
        <div className="editorial-controls">
          <Button
            variant="unstyled"
            type="button"
            onClick={() => {
              if (confirmDiscard()) {
                setCreating(!creating);
                select(null);
              }
            }}
          >
            {creating ? "取消新建" : "新建稿件"}
          </Button>
          <Button
            variant="outline"
            type="button"
            onClick={() => {
              if (confirmDiscard()) {
                setCreating(false);
                select(null);
                setChoosingRelation(true);
              }
            }}
          >
            编辑史事关联
          </Button>
          <label>
            稿件状态
            <Select
              value={filter}
              onChange={(event) => {
                if (!canRefreshList()) return;
                select(null);
                setFilter(event.currentTarget.value);
              }}
            >
              <option value="">草稿与退回</option>
              <option value="draft">草稿</option>
              <option value="rejected">已驳回</option>
            </Select>
          </label>
        </div>
      )}
      {mode === "all" && (
        <div className="editorial-controls">
          <label>
            稿件状态
            <Select
              value={filter}
              onChange={(event) => {
                if (!confirmDiscard()) return;
                select(null);
                setFilter(event.currentTarget.value);
              }}
            >
              <option value="">全部状态</option>
              <option value="draft">草稿</option>
              <option value="rejected">已驳回</option>
              <option value="pending_review">待审核</option>
              <option value="approved">已发布</option>
            </Select>
          </label>
        </div>
      )}
      {creating && mode === "drafts" && (
        <RecordForm
          finish={async () => {
            setCreating(false);
            await refresh();
          }}
        />
      )}
      {choosingRelation && (
        <Dialog
          open
          title="编辑史事关联"
          onOpenChange={(open) => {
            if (!open && confirmDiscard()) {
              setChoosingRelation(false);
              refreshQueries();
            }
          }}
        >
          <RecordRelationChooser>
            {(controls) => (
              <RelationOnlyForm
                {...controls}
                close={() => setChoosingRelation(false)}
              />
            )}
          </RecordRelationChooser>
        </Dialog>
      )}
      {unavailable && (
        <p role="alert">
          记录或阅读版本已不可用，或当前操作未获授权。原表单已清除，请重新选择。
        </p>
      )}
      {items}
    </div>
  );
}
