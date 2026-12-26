import { useEditPanelFocus } from "./useEditPanelFocus";
import { useRef, useState, type FormEvent, type RefObject } from "react";
import { z } from "zod";
import { ApiError } from "@/api/client";
import { EmptyState, ErrorState } from "@/components/ui/states";
import { TablePageSkeleton } from "@/components/ui/page-skeletons";
import { queryData, roleAtLeast, useEditor, useEditorQuery } from "./lifecycle";

import { Input, Select, Textarea } from "@/components/ui/controls";

import { Button } from "@/components/ui/button";

const types = [["text", "文字资料"], ["image", "图片资料"], ["file", "档案文件"]] as const;
const statuses = [["submitted", "待整理"], ["organized", "已整理"], ["in_use", "已采用"], ["archived", "已归档"]] as const;
const materialList = z.array(z.object({
  id: z.number().int().positive(),
  title: z.string(),
  content: z.string().nullish(),
  material_type: z.enum(["text", "image", "file"]),
  file_url: z.string().nullish(),
  submitter_id: z.number().int().positive().nullable(),
  submitter_name: z.string().nullish(),
  status: z.enum(["submitted", "organized", "in_use", "archived"]),
  decision: z.string().nullish(),
  created_at: z.string().nullish(),
  revision: z.number().int().nonnegative(),
}));
type Material = z.infer<typeof materialList>[number];
type Notice = { text: string; error?: true };
type Write = ReturnType<typeof useEditor>["write"];
type MaterialFields = { title: string; content: string; materialType: string; fileUrl: string };
type MaterialDraft = { id: number; revision: number; fields: MaterialFields };

function fileLink(value: string) {
  try {
    const url = new URL(value);
    if (["http:", "https:"].includes(url.protocol) && !url.username && !url.password) return url.href;
  } catch { /* No link for invalid or unsupported destinations. */ }
  return null;
}

function useOperation(write: Write) {
  const active = useRef(false);
  const [pending, setPending] = useState(false);
  const [notice, setNotice] = useState<Notice>();
  const [conflict, setConflict] = useState(false);
  async function perform(path: string, method: "POST" | "PUT" | "DELETE", body: object | undefined,
    success: string, revision?: number, preserveDraft?: () => void,
  ) {
    if (active.current || conflict) return false;
    active.current = true;
    setPending(true);
    setNotice(undefined);
    try {
      await write(path, method, body, revision);
      setNotice({ text: success });
      return true;
    } catch (error) {
      if (error instanceof ApiError && [409, 412, 428].includes(error.status)) {
        setConflict(true);
        preserveDraft?.();
        setNotice({ error: true, text: "素材已变更或执行结果待确认。请刷新资料、重新核对后再操作。" });
      } else {
        setNotice({ error: true, text: error instanceof ApiError && [401, 403, 404].includes(error.status)
          ? "素材当前不可操作，请确认登录状态与权限。"
          : "操作未获确认。提交前请先核对投稿记录或重新加载素材，以免重复。" });
      }
      return false;
    } finally {
      active.current = false;
      setPending(false);
    }
  }
  return { perform, pending, notice, setNotice, conflict, setConflict };
}

function Feedback({ notice }: { notice: Notice | undefined }) {
  return notice ? <p role={notice.error ? "alert" : "status"}>{notice.text}</p> : null;
}

export function SubmitPage({
  formRef,
}: {
  formRef: RefObject<HTMLFormElement | null>;
}) {
  const { write, clearDirty } = useEditor();
  const op = useOperation(write);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const fields = new FormData(form);
    const title = String(fields.get("title") ?? "").trim();
    const content = String(fields.get("content") ?? "").trim();
    if (!title || !content) {
      op.setNotice({ error: true, text: "请填写投稿标题和正文。" });
      return;
    }
    if (await op.perform("/api/materials", "POST", { title, content, materialType: "text" },
      "投稿成功！执书委员整理后交给执笔委员写史。")) { clearDirty(); form.reset(); }
  }
  return (
    <section className="editorial-panel">
      <h1>我要投稿</h1>
      <form
        ref={formRef}
        method="post"
        className="editorial-form"
        onSubmit={(event) => {
          void submit(event);
        }}
      >
        <label>
          投稿标题
          <Input
            name="title"
            placeholder="投稿标题（必填）"
            required
            readOnly={op.pending}
          />
        </label>
        <label>
          投稿内容
          <Textarea
            name="content"
            placeholder="描述你观察到或经历的值得记录的事情"
            required
            readOnly={op.pending}
          />
        </label>
        <Button variant="unstyled" type="submit" disabled={op.pending || op.conflict}>
          {op.pending ? "正在提交…" : "提交投稿"}
        </Button>
        <Feedback notice={op.notice} />
        {op.conflict && <a href="/account">到账户核对投稿记录</a>}
      </form>
    </section>
  );
}

function MaterialForm({
  item,
  pending,
  blocked,
  save,
  close,
  focusRef,
}: {
  item: Material | null;
  pending: boolean;
  blocked: boolean;
  focusRef: RefObject<HTMLInputElement | null>;
  save: (payload: MaterialFields, input: MaterialFields) => Promise<void>;
  close: () => void;
}) {
  const [error, setError] = useState("");
  const [type, setType] = useState<Material["material_type"]>(item?.material_type ?? "text");
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending || blocked) return;
    const data = new FormData(event.currentTarget);
    const input = {
      title: String(data.get("title") ?? ""), content: String(data.get("content") ?? ""),
      materialType: type, fileUrl: String(data.get("fileUrl") ?? ""),
    };
    const title = input.title.trim(), content = input.content.trim(), value = input.fileUrl.trim();
    const url = value ? fileLink(value) : "";
    if (!title || url === null || (type !== "text" && !url)) {
      setError(!title ? "请填写素材标题。" : "请填写有效的 HTTP 或 HTTPS 附件链接。");
      return;
    }
    setError("");
    void save({ title, content, materialType: type, fileUrl: url }, input);
  }
  return (
    <form className="editorial-form" method="post" onSubmit={submit}>
      <fieldset disabled={pending || blocked}>
        <legend>{item ? "编辑素材" : "新建素材"}</legend>
        <label>
          标题
          <Input
            ref={focusRef}
            name="title"
            defaultValue={item?.title ?? ""}
            required
          />
        </label>
        <label>类型<Select value={type} onChange={(event) => setType(event.currentTarget.value as Material["material_type"])}>
          {types.map(([value, label]) => <option value={value} key={value}>{label}</option>)}
        </Select></label>
        <label>内容<Textarea name="content" defaultValue={item?.content ?? ""} /></label>
        <label>附件链接<Input name="fileUrl" type="url" required={type !== "text"} defaultValue={item?.file_url ?? ""} /></label>
        <small>只保存外部链接，不上传或自动加载文件。</small>
        <Button variant="unstyled" type="submit">保存素材</Button>
      </fieldset>
      <Button variant="unstyled" type="button" onClick={close} disabled={pending}>取消</Button>
      {error && <p role="alert">{error}</p>}
    </form>
  );
}

export function Materials({ initialCreate = false }: { initialCreate?: boolean }) {
  const { identity, write, clearDirty, confirmDiscard } = useEditor();
  const staff = roleAtLeast(identity.role, "MaterialCollector");
  const manager = roleAtLeast(identity.role, "SupervisorGeneral");
  const collector = identity.role === "MaterialCollector";
  const editPanel = useEditPanelFocus<HTMLInputElement>();
  const [filter, setFilter] = useState("");
  const [editing, setEditing] = useState<Material | null | undefined>(initialCreate ? null : undefined);
  const [confirmDelete, setConfirmDelete] = useState<number | null>(null);
  // This editor unmounts on an account/permission epoch change. Keep only the
  // user's input in memory; never persist it or replay it as a new write.
  const [draft, setDraft] = useState<MaterialDraft | null>(null);
  const [confirmReload, setConfirmReload] = useState(false);
  const op = useOperation(write);
  const query = useEditorQuery(["materials", filter], filter && collector ? "/api/materials?status=" + filter : "/api/materials", materialList, staff);
  const rows = queryData(query);
  const blocked = op.pending || op.conflict;
  const editableRevision = editing && rows?.find((row) => row.id === editing.id && row.revision === editing.revision && row.revision > 0);
  const nextStatus = {
    submitted: ["organized", "确认已整理"],
    organized: ["in_use", "标记已采用"],
    in_use: ["archived", "归档"],
    archived: null,
  } as const;
  if (!staff) return <EmptyState title="当前角色不可访问素材工作台" />;
  function discard() {
    if (!confirmDiscard()) return false;
    setDraft(null);
    setConfirmReload(false);
    return true;
  }
  async function reload(recover?: MaterialDraft) {
    setConfirmReload(false);
    const result = await query.refetch();
    if (!result.isSuccess) {
      if (recover && result.error instanceof ApiError && [401, 403, 404].includes(result.error.status)) {
        setDraft(null);
        setEditing(undefined);
        clearDirty();
      }
      return;
    }
    setConfirmDelete(null);
    op.setConflict(false);
    if (!recover) {
      setEditing(undefined);
      return;
    }
    const latest = result.data.find((row) => row.id === recover.id);
    if (!latest) {
      setDraft(null);
      setEditing(undefined);
      clearDirty();
      op.setNotice({ error: true, text: "此素材已不存在或当前账户无法访问。保留的草稿已清除。" });
      return;
    }
    setEditing(latest.revision > 0 ? latest : undefined);
    op.setNotice({ text: latest.revision > 0
      ? `已载入服务器修订 ${latest.revision}。请对照未保存草稿逐项核对，本次重新加载没有提交修改。`
      : "此素材尚无可写修订。可复制未保存草稿，暂不能提交。" });
  }
  function requestReload() {
    if (draft) setConfirmReload(true);
    else if (discard()) void reload();
  }
  async function update(row: Material, extra: string, method: "PUT" | "DELETE", body: object | undefined) {
    if (row.revision < 1 || !discard()) return;
    if (await op.perform("/api/materials/" + row.id + extra, method, body, "素材已更新。", row.revision)) await reload();
  }
  return (
    <section className="editorial-panel">
      <h2>素材</h2>
      <p>整理投稿，记录内容建议是否采纳。</p>
      <div className="editorial-controls">
        <Button variant="unstyled" type="button" disabled={blocked} onClick={() => { if (discard()) setEditing(null); }}>上传新素材</Button>
        {collector && <label>素材状态筛选<Select value={filter} disabled={blocked || editing !== undefined} onChange={(event) => setFilter(event.currentTarget.value)}>
          <option value="">全部状态</option>
          {statuses.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </Select></label>}
        {op.conflict && !confirmReload && <Button variant="unstyled" type="button" disabled={query.isFetching} onClick={requestReload}>重新加载素材</Button>}
      </div>
      <Feedback notice={op.notice} />
      {draft && (!rows || rows.some((row) => row.id === draft.id)) && (
        <section className="editorial-card" aria-label="未保存的素材草稿">
          <h3>未保存的素材草稿</h3>
          <p>以下是你基于修订 {draft.revision} 的输入。仅保留在当前页面，可以选择并复制，不会自动合并或提交。</p>
          <div className="editorial-form">
            <label>未保存标题<Input readOnly value={draft.fields.title} /></label>
            <label>未保存正文<Textarea aria-label="未保存正文" readOnly value={draft.fields.content} /></label>
            <p>原选类型：{types.find(([value]) => value === draft.fields.materialType)?.[1]}</p>
            {draft.fields.fileUrl && <label>未保存附件链接<Input readOnly value={draft.fields.fileUrl} /></label>}
          </div>
          {confirmReload && <div className="editorial-actions" role="group" aria-label="确认载入服务器修订">
            <p>载入最新修订后，请手动核对并选择需要保留的修改。</p>
            <Button variant="unstyled" type="button" onClick={() => setConfirmReload(false)}>取消重新加载</Button>
            <Button variant="unstyled" type="button" onClick={() => { void reload(draft); }}>载入最新修订</Button>
          </div>}
        </section>
      )}
      {editing && rows && !editableRevision && <p role="alert">当前素材或其修订已不可用，请重新读取。</p>}
      {(editing === null || editableRevision) && (
        <MaterialForm
          focusRef={editPanel.ref}
          key={editableRevision ? `${editableRevision.id}:${editableRevision.revision}` : "new"}
          item={editableRevision || null} pending={op.pending} blocked={op.conflict}
          close={() => { if (discard()) setEditing(undefined); }}
          save={async (body, input) => {
            if (editing && !editableRevision) return;
            if (await op.perform(editableRevision ? "/api/materials/" + editableRevision.id : "/api/materials",
              editableRevision ? "PUT" : "POST", body, "素材已保存。", editableRevision?.revision,
              editableRevision ? () => setDraft({ id: editableRevision.id, revision: editableRevision.revision, fields: input }) : undefined)) {
              clearDirty();
              setDraft(null);
              await reload();
            }
          }}
        />
      )}
      {query.isError ? <ErrorState title="素材加载失败" onRetry={requestReload} />
        : !rows ? <TablePageSkeleton label="正在加载素材" className="page-skeleton--editorial-records" />
        : rows.length === 0 ? <EmptyState title="暂无素材资料" />
        : <ul className="editorial-list">
          {rows.map((row) => {
            const next = collector ? nextStatus[row.status] : null;
            const attachment = row.file_url ? fileLink(row.file_url) : null;
            const frozen = blocked || row.revision < 1;
            const canDelete = manager || (identity.role !== "DraftWriter" && row.submitter_id === identity.id);
            return (
              <li className="editorial-card" key={row.id}>
                <h3>{row.title}</h3>
                <p>{types.find(([type]) => type === row.material_type)?.[1]} · {statuses.find(([status]) => status === row.status)?.[1]} · {
                  row.decision === "accepted" ? "已采纳" : row.decision === "rejected" ? "未采纳" : "待处理"
                }</p>
                <details>
                  <summary>查看素材</summary>
                  {row.submitter_name && <p>提交者：{row.submitter_name}</p>}
                  {row.created_at && <p>提交时间：{row.created_at}</p>}
                  <p className="editorial-prose">{row.content}</p>
                  {attachment && <a href={attachment} rel="noopener noreferrer" target="_blank">打开附件（新窗口）</a>}
                  {!attachment && row.file_url && <p>附件链接格式不受支持。</p>}
                </details>
                {row.revision < 1 && <p>尚无可写入的修订号。此素材暂只读，请刷新后再核对。</p>}
                <div className="editorial-actions">
                  <Button
                    variant="unstyled"
                    type="button"
                    disabled={frozen}
                    onClick={() => {
                      if (discard()) {
                        setEditing(row);
                        editPanel.reveal();
                      }
                    }}
                  >
                    编辑
                  </Button>
                  <Button variant="unstyled" type="button" disabled={frozen || row.decision === "accepted"} onClick={() => { void update(row, "/decision", "PUT", { decision: "accepted" }); }}>采纳</Button>
                  <Button variant="unstyled" type="button" disabled={blocked || row.decision === "rejected"} onClick={() => { void update(row, "/decision", "PUT", { decision: "rejected" }); }}>未采纳</Button>
                  {next && <Button variant="unstyled" type="button" disabled={frozen} onClick={() => { void update(row, "", "PUT", { status: next[0] }); }}>{next[1]}</Button>}
                  {canDelete && (confirmDelete === row.id ? <>
                    <Button variant="unstyled" type="button" disabled={blocked} onClick={() => { void update(row, "", "DELETE", undefined); }}>确认删除（不可撤销）</Button>
                    <Button variant="unstyled" type="button" disabled={op.pending} onClick={() => setConfirmDelete(null)}>取消删除</Button>
                  </> : <Button variant="unstyled" type="button" disabled={frozen} onClick={() => setConfirmDelete(row.id)}>删除</Button>)}
                </div>
              </li>
            );
          })}
        </ul>}
    </section>
  );
}
