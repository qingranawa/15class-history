import {
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type RefObject,
} from "react";
import { z } from "zod";
import { Link } from "react-router";
import { ApiError } from "@/api/client";
import { EmptyState, ErrorState } from "@/components/ui/states";
import { TablePageSkeleton } from "@/components/ui/page-skeletons";
import { queryData, roleAtLeast, useEditor, useEditorQuery } from "./lifecycle";

import { Input, Select, Textarea } from "@/components/ui/controls";

import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Search, FileText, Image as ImageIcon, File } from "lucide-react";
import { RecordBodyPreview } from "./RecordBodyPreview";
import "./materials.css";

const types = [
  ["text", "文字资料"],
  ["image", "图片资料"],
  ["file", "档案文件"],
] as const;
const statuses = [
  ["submitted", "待整理"],
  ["organized", "已整理"],
  ["in_use", "已采用"],
  ["archived", "已归档"],
] as const;
const materialList = z.array(
  z.object({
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
  }),
);
type Material = z.infer<typeof materialList>[number];
type Notice = { text: string; error?: true };
type Write = ReturnType<typeof useEditor>["write"];
type MaterialFields = {
  title: string;
  content: string;
  materialType: string;
  fileUrl: string;
};
type MaterialDraft = { id: number; revision: number; fields: MaterialFields };

function fileLink(value: string) {
  try {
    const url = new URL(value);
    if (
      ["http:", "https:"].includes(url.protocol) &&
      !url.username &&
      !url.password
    )
      return url.href;
  } catch {
    /* No link for invalid or unsupported destinations. */
  }
  return null;
}

function useOperation(write: Write) {
  const active = useRef(false);
  const [pending, setPending] = useState(false);
  const [notice, setNotice] = useState<Notice>();
  const [conflict, setConflict] = useState(false);
  async function perform(
    path: string,
    method: "POST" | "PUT" | "DELETE",
    body: object | undefined,
    success: string,
    revision?: number,
    preserveDraft?: () => void,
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
        setNotice({
          error: true,
          text: "素材已变更或执行结果待确认。请刷新资料、重新核对后再操作。",
        });
      } else {
        setNotice({
          error: true,
          text:
            error instanceof ApiError && [401, 403, 404].includes(error.status)
              ? "素材当前不可操作，请确认登录状态与权限。"
              : "操作未获确认。提交前请先核对投稿记录或重新加载素材，以免重复。",
        });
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
  return notice ? (
    <p role={notice.error ? "alert" : "status"}>{notice.text}</p>
  ) : null;
}

export function SubmitPage({
  formRef,
}: {
  formRef: RefObject<HTMLFormElement | null>;
}) {
  const { write, clearDirty, beginFormSave, commitFormSave } = useEditor();
  const op = useOperation(write);
  const [characterCount, setCharacterCount] = useState(0);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const fields = new FormData(form);
    const submitted = beginFormSave(form);
    const title = String(fields.get("title") ?? "").trim();
    const content = String(fields.get("content") ?? "").trim();
    if (!title || !content) {
      op.setNotice({ error: true, text: "请填写投稿标题和正文。" });
      return;
    }
    if (
      await op.perform(
        "/api/materials",
        "POST",
        { title, content, materialType: "text" },
        "投稿成功！执书委员整理后交给执笔委员写史。",
      )
    ) {
      if (commitFormSave(submitted)) {
        clearDirty();
        form.reset();
      }
    }
  }
  return (
    <section className="submission-page" aria-labelledby="submission-heading">
      <header className="submission-header">
        <p className="submission-eyebrow" lang="en">
          MANUSCRIPT SUBMISSION
        </p>
        <h1 id="submission-heading">
          提交草稿<span>。</span>
        </h1>
        <p className="submission-intro">记录你所见、所闻、所经历的班级往事。</p>
        <div className="submission-meta">
          <p>壹拾伍班班史编纂委员会 · 投稿处</p>
          <Link to="/contribute">
            投稿指南 <span aria-hidden="true">↗</span>
          </Link>
        </div>
      </header>
      <form
        ref={formRef}
        method="post"
        className="editorial-form submission-form"
        onReset={() => setCharacterCount(0)}
        onSubmit={(event) => {
          void submit(event);
        }}
      >
        <div className="submission-field">
          <label htmlFor="submission-title">
            稿件标题 <span aria-hidden="true">*</span>
          </label>
          <Input
            id="submission-title"
            className="submission-title"
            name="title"
            placeholder="为这段往事拟一个标题"
            required
            readOnly={op.pending}
          />
        </div>
        <div className="submission-field">
          <label htmlFor="submission-content">
            稿件正文 <span aria-hidden="true">*</span>
          </label>
          <Textarea
            id="submission-content"
            className="submission-paper"
            name="content"
            placeholder="从这里开始记录……"
            aria-describedby="submission-content-help"
            required
            readOnly={op.pending}
            onChange={(event) =>
              setCharacterCount(Array.from(event.currentTarget.value).length)
            }
          />
          <div className="submission-meta">
            <p id="submission-content-help">
              建议写明事件时间、经过及相关事实。
            </p>
            <span className="submission-count" aria-label="正文字数">
              {characterCount} 字
            </span>
          </div>
        </div>
        <div className="submission-actions">
          <p>
            请尊重事实，遵守<Link to="/principle">编纂宪章</Link>。
          </p>
          <Button
            className="submission-action"
            variant="unstyled"
            type="submit"
            disabled={op.pending || op.conflict}
          >
            {op.pending ? (
              "正在提交…"
            ) : (
              <>
                提交草稿 <span aria-hidden="true">→</span>
              </>
            )}
          </Button>
        </div>
        <Feedback notice={op.notice} />
        {op.conflict && <Link to="/account">到账户核对投稿记录</Link>}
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
}: {
  item: Material | null;
  pending: boolean;
  blocked: boolean;
  save: (payload: MaterialFields, input: MaterialFields) => Promise<void>;
  close: () => void;
}) {
  const { markDirty } = useEditor();
  const [error, setError] = useState("");
  const [type, setType] = useState<Material["material_type"]>(
    item?.material_type ?? "text",
  );
  const [content, setContent] = useState(item?.content ?? "");
  const titleRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    titleRef.current?.focus();
  }, []);
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending || blocked) return;
    const data = new FormData(event.currentTarget);
    const input = {
      title: String(data.get("title") ?? ""),
      content: String(data.get("content") ?? ""),
      materialType: type,
      fileUrl: String(data.get("fileUrl") ?? ""),
    };
    const title = input.title.trim(),
      body = input.content.trim(),
      value = input.fileUrl.trim();
    const url = value ? fileLink(value) : "";
    if (!title || url === null || (type !== "text" && !url)) {
      setError(
        !title ? "请填写素材标题。" : "请填写有效的 HTTP 或 HTTPS 附件链接。",
      );
      return;
    }
    setError("");
    void save(
      { title, content: body, materialType: type, fileUrl: url },
      input,
    );
  }
  return (
    <form className="editorial-form" method="post" onSubmit={submit}>
      <fieldset disabled={pending || blocked}>
        <section className="editorial-form__section">
          <h3>基本信息</h3>
          <label>
            标题
            <Input
              ref={titleRef}
              name="title"
              defaultValue={item?.title ?? ""}
              required
            />
          </label>
          <label>
            类型
            <Select
              aria-label="类型"
              preserveMovedFocus
              value={type}
              onChange={(event) => {
                setType(event.currentTarget.value as Material["material_type"]);
                markDirty();
              }}
            >
              {types.map(([value, label]) => (
                <option value={value} key={value}>
                  {label}
                </option>
              ))}
            </Select>
          </label>
        </section>
        <section className="editorial-form__section">
          <h3>内容与附件</h3>
          <label>
            内容
            <Textarea
              name="content"
              value={content}
              onChange={(event) => setContent(event.currentTarget.value)}
            />
          </label>
          {type === "text" && <RecordBodyPreview value={content} />}
          <label>
            附件链接
            <Input
              name="fileUrl"
              type="url"
              required={type !== "text"}
              defaultValue={item?.file_url ?? ""}
            />
          </label>
          <small>
            当前仅登记外部 HTTP(S) 附件链接；不上传、不复制或托管文件。
          </small>
        </section>
        {error && <p role="alert">{error}</p>}
      </fieldset>
      <div className="editorial-form__actions">
        <Button
          variant="outline"
          type="button"
          onClick={close}
          disabled={pending}
        >
          取消
        </Button>
        <Button type="submit" disabled={pending || blocked}>
          {pending ? "正在保存…" : "保存素材"}
        </Button>
      </div>
    </form>
  );
}

const typeLabel = (type: Material["material_type"]) =>
  types.find(([value]) => value === type)?.[1] ?? type;
const statusLabel = (status: Material["status"]) =>
  statuses.find(([value]) => value === status)?.[1] ?? status;
const decisionLabel = (decision: Material["decision"]) =>
  decision === "accepted"
    ? "已采纳"
    : decision === "rejected"
      ? "未采纳"
      : "待处理";

function MaterialType({ type }: { type: Material["material_type"] }) {
  const Icon = type === "text" ? FileText : type === "image" ? ImageIcon : File;
  return (
    <span className="material-type">
      <Icon size={16} aria-hidden="true" />
      {typeLabel(type)}
    </span>
  );
}

function MaterialPreview({ row }: { row: Material }) {
  const [showImage, setShowImage] = useState(false);
  const [imageFailed, setImageFailed] = useState(false);
  const attachment = row.file_url ? fileLink(row.file_url) : null;
  return (
    <div className="material-preview">
      <dl className="material-preview__meta">
        <div>
          <dt>提交者</dt>
          <dd>{row.submitter_name || "未提供"}</dd>
        </div>
        <div>
          <dt>提交时间</dt>
          <dd>{row.created_at || "未提供"}</dd>
        </div>
        <div>
          <dt>素材类型</dt>
          <dd>{typeLabel(row.material_type)}</dd>
        </div>
        <div>
          <dt>整理状态</dt>
          <dd>{statusLabel(row.status)}</dd>
        </div>
        <div>
          <dt>采纳状态</dt>
          <dd>{decisionLabel(row.decision)}</dd>
        </div>
      </dl>
      {row.material_type === "text" ? (
        <RecordBodyPreview
          value={row.content ?? ""}
          label="素材正文"
          heading="正文"
        />
      ) : (
        <section className="material-preview__content">
          <h3>素材内容</h3>
          {row.content && <p className="editorial-prose">{row.content}</p>}
          {row.material_type === "image" &&
            attachment &&
            (imageFailed ? (
              <p role="status">图片加载失败，请通过附件链接查看。</p>
            ) : showImage ? (
              <img
                src={attachment}
                alt={row.title}
                onError={() => setImageFailed(true)}
                referrerPolicy="no-referrer"
              />
            ) : (
              <Button
                variant="outline"
                type="button"
                onClick={() => setShowImage(true)}
              >
                加载图片预览
              </Button>
            ))}
        </section>
      )}
      {attachment && (
        <a
          className="text-link"
          href={attachment}
          rel="noopener noreferrer"
          target="_blank"
        >
          打开附件（新窗口）
        </a>
      )}
      {!attachment && row.file_url && <p>附件链接格式不受支持。</p>}
      {row.revision < 1 && (
        <p>尚无可写入的修订号。此素材暂只读，请刷新后再核对。</p>
      )}
    </div>
  );
}

const relatedRecord = z.object({
  id: z.number().int().positive(),
  title: z.string(),
  revision: z.number().int().nonnegative(),
  status: z.string(),
});
const materialRelations = z.object({
  items: z.array(relatedRecord),
  choices: z.array(relatedRecord),
  total: z.number().int().nonnegative(),
  page: z.number().int().positive(),
  page_size: z.number().int().positive(),
  revision: z.number().int().positive(),
});

function MaterialRecordLinks({
  row,
  reload,
}: {
  row: Material;
  reload: () => Promise<void>;
}) {
  const { identity, write, runPending } = useEditor();
  const permitted =
    roleAtLeast(identity.role, "DraftWriter") &&
    (identity.role === "DraftWriter" ||
      roleAtLeast(identity.role, "SupervisorGeneral"));
  const [expanded, setExpanded] = useState(false);
  const [search, setSearch] = useState("");
  const [term, setTerm] = useState("");
  const [page, setPage] = useState(1);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice>();
  const lock = useRef(false);
  const base = "/api/materials/" + row.id + "/records";
  const query = useEditorQuery(
    ["material-record-links", row.id, term, page],
    base + "?" + new URLSearchParams({ q: term, page: String(page) }),
    materialRelations,
    permitted && expanded,
    0,
  );
  const data = query.isSuccess ? query.data : undefined;
  if (!permitted) return null;
  async function update(record: z.infer<typeof relatedRecord>, link: boolean) {
    if (
      lock.current ||
      !data ||
      query.isFetching ||
      row.revision !== data.revision ||
      (link && row.decision !== "accepted")
    )
      return;
    if (
      !link &&
      !window.confirm("确认解除此素材与史事的关联？不会删除史事或素材。")
    )
      return;
    lock.current = true;
    setBusy(true);
    setNotice(undefined);
    try {
      await runPending(async () => {
        await write(
          base + "/" + record.id,
          link ? "PUT" : "DELETE",
          { record_revision: record.revision },
          data.revision,
          true,
        );
        const result = await query.refetch();
        if (
          !result.isSuccess ||
          result.data.revision <= data.revision ||
          result.data.items.some((item) => item.id === record.id) !== link
        )
          throw new Error("关联待核对");
        await reload();
        setNotice({ text: link ? "已核实史事关联。" : "已核实关联解除。" });
      });
    } catch {
      setNotice({ text: "关联结果待核对。请重新读取后再操作。", error: true });
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  return (
    <section className="material-record-links" aria-label="关联史事">
      <Button
        type="button"
        variant="outline"
        aria-expanded={expanded}
        onClick={() => setExpanded(!expanded)}
      >
        管理关联史事
      </Button>
      {expanded && (
        <>
          <p>
            关联保留素材来源，不改变史事正文、访问等级或审核状态。仅已采纳素材可以新建关联。
          </p>
          <Link className="text-link" to="/admin?tab=drafts&action=create">
            新建稿件（创建后返回关联）
          </Link>
          <Feedback notice={notice} />
          {query.isError ? (
            <ErrorState
              title="关联加载失败"
              onRetry={() => void query.refetch()}
            />
          ) : !data ? (
            <p role="status">正在读取可关联史事…</p>
          ) : (
            <>
              <h4>已关联史事</h4>
              {data.items.length ? (
                <ul>
                  {data.items.map((record) => (
                    <li key={record.id}>
                      <span>
                        #{record.id} · {record.title}
                      </span>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={
                          busy ||
                          query.isFetching ||
                          data.revision !== row.revision
                        }
                        onClick={() => void update(record, false)}
                      >
                        解除关联
                      </Button>
                    </li>
                  ))}
                </ul>
              ) : (
                <p>暂无可管理的关联。</p>
              )}
              <h4>选择可编辑的史事</h4>
              <form
                data-dirty-ignore=""
                className="material-preview__actions"
                onSubmit={(event) => {
                  event.preventDefault();
                  setTerm(search.trim());
                  setPage(1);
                }}
              >
                <Input
                  aria-label="搜索可关联史事"
                  value={search}
                  onChange={(event) => setSearch(event.currentTarget.value)}
                  placeholder="标题或史事编号"
                />
                <Button type="submit" variant="outline">
                  搜索
                </Button>
              </form>
              {data.choices.length ? (
                <ul>
                  {data.choices.map((record) => (
                    <li key={record.id}>
                      <span>
                        #{record.id} · {record.title}
                      </span>
                      <Button
                        type="button"
                        size="sm"
                        disabled={
                          busy ||
                          query.isFetching ||
                          data.revision !== row.revision ||
                          row.decision !== "accepted"
                        }
                        onClick={() => void update(record, true)}
                      >
                        关联
                      </Button>
                    </li>
                  ))}
                </ul>
              ) : (
                <p>无可关联的史事。</p>
              )}
              <nav
                className="material-preview__actions"
                aria-label="关联候选分页"
              >
                <Button
                  type="button"
                  variant="outline"
                  disabled={busy || query.isFetching || page <= 1}
                  onClick={() => setPage(page - 1)}
                >
                  上一页
                </Button>
                <span>
                  第 {page} 页 · 共 {data.total} 条
                </span>
                <Button
                  type="button"
                  variant="outline"
                  disabled={
                    busy ||
                    query.isFetching ||
                    page * data.page_size >= data.total
                  }
                  onClick={() => setPage(page + 1)}
                >
                  下一页
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  disabled={busy || query.isFetching}
                  onClick={() =>
                    void (async () => {
                      await query.refetch();
                      await reload();
                    })()
                  }
                >
                  重新读取关联
                </Button>
              </nav>
            </>
          )}
        </>
      )}
    </section>
  );
}

export function Materials({
  initialCreate = false,
}: {
  initialCreate?: boolean;
}) {
  const { identity, write, clearDirty, confirmDiscard } = useEditor();
  const staff = roleAtLeast(identity.role, "MaterialCollector");
  const manager = roleAtLeast(identity.role, "SupervisorGeneral");
  const collector = identity.role === "MaterialCollector";
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("");
  const [decision, setDecision] = useState("");
  const [selected, setSelected] = useState<number | null>(null);
  const [editing, setEditing] = useState<Material | null | undefined>(
    initialCreate ? null : undefined,
  );
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [draft, setDraft] = useState<MaterialDraft | null>(null);
  const [confirmReload, setConfirmReload] = useState(false);
  const op = useOperation(write);
  const query = useEditorQuery(
    ["materials"],
    "/api/materials",
    materialList,
    staff,
  );
  const rows = queryData(query);
  const blocked = op.pending || op.conflict || query.isError;
  const selectedRow = rows?.find((row) => row.id === selected);
  const editable =
    editing &&
    rows?.find(
      (row) =>
        row.id === editing.id &&
        row.revision === editing.revision &&
        row.revision > 0,
    );
  const term = search.trim().toLocaleLowerCase();
  const filtered = rows?.filter(
    (row) =>
      (!term ||
        [row.title, row.submitter_name ?? ""].some((value) =>
          value.toLocaleLowerCase().includes(term),
        )) &&
      (!status || row.status === status) &&
      (!decision || (row.decision || "pending") === decision),
  );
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
  function close() {
    if (!discard()) return;
    setEditing(undefined);
    setSelected(null);
    setConfirmDelete(false);
  }
  function openPreview(id: number) {
    if (!discard()) return;
    if (!op.conflict) op.setNotice(undefined);
    setSelected(id);
    setConfirmDelete(false);
  }
  async function reload(recover?: MaterialDraft) {
    setConfirmReload(false);
    const result = await query.refetch();
    if (!result.isSuccess) {
      if (
        recover &&
        result.error instanceof ApiError &&
        [401, 403, 404].includes(result.error.status)
      ) {
        setDraft(null);
        setEditing(undefined);
        setSelected(null);
        clearDirty();
      }
      return;
    }
    setConfirmDelete(false);
    op.setConflict(false);
    if (!recover) {
      setEditing(undefined);
      return;
    }
    const latest = result.data.find((row) => row.id === recover.id);
    if (!latest) {
      setDraft(null);
      setEditing(undefined);
      setSelected(null);
      clearDirty();
      op.setNotice({
        error: true,
        text: "此素材已不存在或当前账户无法访问。保留的草稿已清除。",
      });
      return;
    }
    setEditing(latest.revision > 0 ? latest : undefined);
    op.setNotice({
      text:
        latest.revision > 0
          ? "已载入服务器修订 " +
            latest.revision +
            "。请对照未保存草稿逐项核对，本次重新加载没有提交修改。"
          : "此素材尚无可写修订。可复制未保存草稿，暂不能提交。",
    });
  }
  function requestReload() {
    if (draft) setConfirmReload(true);
    else if (discard()) void reload();
  }
  async function update(
    row: Material,
    extra: string,
    method: "PUT" | "DELETE",
    body: object | undefined,
  ) {
    if (row.revision < 1 || !discard()) return;
    if (
      await op.perform(
        "/api/materials/" + row.id + extra,
        method,
        body,
        "素材已更新。",
        row.revision,
      )
    ) {
      if (method === "DELETE") setSelected(null);
      await reload();
    }
  }
  const draftPanel = draft &&
    (!rows || rows.some((row) => row.id === draft.id)) && (
      <section className="editorial-card" aria-label="未保存的素材草稿">
        <h3>未保存的素材草稿</h3>
        <p>
          以下是你基于修订 {draft.revision}{" "}
          的输入。仅保留在当前页面，可以选择并复制，不会自动合并或提交。
        </p>
        <div className="editorial-form">
          <label>
            未保存标题
            <Input readOnly value={draft.fields.title} />
          </label>
          <label>
            未保存正文
            <Textarea
              aria-label="未保存正文"
              readOnly
              value={draft.fields.content}
            />
          </label>
          <p>
            原选类型：
            {types.find(([value]) => value === draft.fields.materialType)?.[1]}
          </p>
          {draft.fields.fileUrl && (
            <label>
              未保存附件链接
              <Input readOnly value={draft.fields.fileUrl} />
            </label>
          )}
        </div>
        {confirmReload && (
          <div
            className="editorial-actions"
            role="group"
            aria-label="确认载入服务器修订"
          >
            <p>载入最新修订后，请手动核对并选择需要保留的修改。</p>
            <Button
              variant="outline"
              type="button"
              onClick={() => setConfirmReload(false)}
            >
              取消重新加载
            </Button>
            <Button
              type="button"
              onClick={() => {
                void reload(draft);
              }}
            >
              载入最新修订
            </Button>
          </div>
        )}
      </section>
    );
  const conflictControls = op.conflict && !confirmReload && (
    <Button
      variant="outline"
      type="button"
      disabled={query.isFetching}
      onClick={requestReload}
    >
      重新加载素材
    </Button>
  );
  const modalOpen = editing !== undefined || selected !== null;
  return (
    <section className="editorial-panel material-workspace">
      <header className="material-workspace__header">
        <div>
          <h2>素材管理</h2>
          <p>整理投稿，记录内容建议是否采纳。</p>
        </div>
        <Button
          type="button"
          disabled={blocked}
          onClick={() => {
            if (discard()) {
              op.setNotice(undefined);
              setSelected(null);
              setEditing(null);
            }
          }}
        >
          登记新素材
        </Button>
      </header>
      <div
        className="material-workspace__stages"
        role="group"
        aria-label="按整理流程查看"
      >
        {statuses.map(([value, label]) => (
          <Button
            key={value}
            type="button"
            variant="outline"
            aria-pressed={status === value}
            onClick={() => setStatus(status === value ? "" : value)}
          >
            {label}{" "}
            {rows?.filter((item) => item.status === value).length ?? "—"}
          </Button>
        ))}
      </div>
      <div className="material-toolbar">
        <label className="material-toolbar__search">
          <span>搜索素材</span>
          <span className="material-toolbar__input">
            <Search size={17} aria-hidden="true" />
            <Input
              value={search}
              onChange={(event) => setSearch(event.currentTarget.value)}
              placeholder="搜索标题或提交者"
            />
          </span>
        </label>
        <label>
          整理状态
          <Select
            aria-label="整理状态"
            value={status}
            onChange={(event) => setStatus(event.currentTarget.value)}
          >
            <option value="">全部整理状态</option>
            {statuses.map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </Select>
        </label>
        <label>
          采纳状态
          <Select
            aria-label="采纳状态"
            value={decision}
            onChange={(event) => setDecision(event.currentTarget.value)}
          >
            <option value="">全部采纳状态</option>
            <option value="pending">待处理</option>
            <option value="accepted">已采纳</option>
            <option value="rejected">未采纳</option>
          </Select>
        </label>
        {(search || status || decision) && (
          <Button
            variant="ghost"
            type="button"
            onClick={() => {
              setSearch("");
              setStatus("");
              setDecision("");
            }}
          >
            清除筛选
          </Button>
        )}
      </div>
      {!modalOpen && (
        <>
          <Feedback notice={op.notice} />
          {conflictControls}
          {draftPanel}
        </>
      )}
      {query.isError ? (
        <ErrorState title="素材加载失败" onRetry={requestReload} />
      ) : !rows ? (
        <TablePageSkeleton
          label="正在加载素材"
          className="page-skeleton--editorial-records"
        />
      ) : !filtered?.length ? (
        <EmptyState
          title={rows.length ? "没有符合筛选条件的素材" : "暂无素材资料"}
        />
      ) : (
        <div className="material-table-wrap">
          <p className="material-table-count" role="status">
            共 {filtered.length} 条素材
          </p>
          <table className="material-table">
            <thead>
              <tr>
                {[
                  "素材标题",
                  "素材类型",
                  "提交者",
                  "提交时间",
                  "整理状态",
                  "采纳状态",
                  "操作",
                ].map((label) => (
                  <th scope="col" key={label}>
                    {label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {filtered.map((row) => (
                <tr key={row.id}>
                  <th scope="row" className="material-table__title">
                    <Button
                      variant="ghost"
                      type="button"
                      onClick={() => openPreview(row.id)}
                    >
                      {row.title}
                    </Button>
                  </th>
                  <td data-label="素材类型">
                    <MaterialType type={row.material_type} />
                  </td>
                  <td data-label="提交者">{row.submitter_name || "未提供"}</td>
                  <td data-label="提交时间" className="material-table__time">
                    {row.created_at || "未提供"}
                  </td>
                  <td data-label="整理状态">
                    <span className="material-state">
                      {statusLabel(row.status)}
                    </span>
                  </td>
                  <td data-label="采纳状态">
                    <span
                      className="material-state"
                      data-decision={row.decision || "pending"}
                    >
                      {decisionLabel(row.decision)}
                    </span>
                  </td>
                  <td data-label="操作">
                    <Button
                      variant="outline"
                      size="sm"
                      type="button"
                      aria-label={"查看素材：" + row.title}
                      onClick={() => openPreview(row.id)}
                    >
                      查看
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {modalOpen && (
        <Dialog
          open
          title={
            editing !== undefined
              ? editing
                ? "编辑素材"
                : "登记新素材"
              : "素材详情"
          }
          onOpenChange={(open) => {
            if (!open) close();
          }}
        >
          <div className="material-dialog">
            <Feedback notice={op.notice} />
            {conflictControls}
            {query.isError && !op.conflict && (
              <ErrorState title="素材重新加载失败" onRetry={requestReload} />
            )}
            {draftPanel}
            {editing !== undefined ? (
              editing && rows && !editable ? (
                <p role="alert">当前素材或其修订已不可用，请重新读取。</p>
              ) : (
                (editing === null || editable) && (
                  <MaterialForm
                    key={
                      editable ? editable.id + ":" + editable.revision : "new"
                    }
                    item={editable || null}
                    pending={op.pending}
                    blocked={op.conflict || query.isError}
                    close={close}
                    save={async (body, input) => {
                      if (editing && !editable) return;
                      if (
                        await op.perform(
                          editable
                            ? "/api/materials/" + editable.id
                            : "/api/materials",
                          editable ? "PUT" : "POST",
                          body,
                          "素材已保存。",
                          editable?.revision,
                          editable
                            ? () =>
                                setDraft({
                                  id: editable.id,
                                  revision: editable.revision,
                                  fields: input,
                                })
                            : undefined,
                        )
                      ) {
                        clearDirty();
                        setDraft(null);
                        setSelected(null);
                        setEditing(undefined);
                        await reload();
                      }
                    }}
                  />
                )
              )
            ) : selectedRow ? (
              <>
                <h3 className="material-preview__title">{selectedRow.title}</h3>
                <MaterialPreview
                  key={selectedRow.id + ":" + selectedRow.revision}
                  row={selectedRow}
                />
                <MaterialRecordLinks
                  key={selectedRow.id}
                  row={selectedRow}
                  reload={async () => {
                    await query.refetch();
                  }}
                />
                <div className="material-preview__actions">
                  <Button
                    variant="outline"
                    type="button"
                    disabled={blocked || selectedRow.revision < 1}
                    onClick={() => {
                      if (discard()) {
                        setEditing(selectedRow);
                        setSelected(null);
                      }
                    }}
                  >
                    编辑
                  </Button>
                  <Button
                    type="button"
                    disabled={
                      blocked ||
                      selectedRow.revision < 1 ||
                      selectedRow.decision === "accepted"
                    }
                    onClick={() => {
                      void update(selectedRow, "/decision", "PUT", {
                        decision: "accepted",
                      });
                    }}
                  >
                    采纳
                  </Button>
                  <Button
                    variant="outline"
                    type="button"
                    disabled={
                      blocked ||
                      selectedRow.revision < 1 ||
                      selectedRow.decision === "rejected"
                    }
                    onClick={() => {
                      void update(selectedRow, "/decision", "PUT", {
                        decision: "rejected",
                      });
                    }}
                  >
                    不采纳
                  </Button>
                </div>
                <div className="material-preview__secondary">
                  {collector && nextStatus[selectedRow.status] && (
                    <Button
                      variant="outline"
                      type="button"
                      disabled={
                        blocked ||
                        selectedRow.revision < 1 ||
                        (selectedRow.status === "organized" &&
                          selectedRow.decision !== "accepted")
                      }
                      onClick={() => {
                        const next = nextStatus[selectedRow.status];
                        if (next)
                          void update(selectedRow, "", "PUT", {
                            status: next[0],
                          });
                      }}
                    >
                      {nextStatus[selectedRow.status]?.[1]}
                    </Button>
                  )}
                  {(manager ||
                    (identity.role !== "DraftWriter" &&
                      selectedRow.submitter_id === identity.id)) &&
                    (confirmDelete ? (
                      <>
                        <span role="alert">删除后无法恢复。</span>
                        <Button
                          variant="destructive"
                          type="button"
                          disabled={blocked}
                          onClick={() => {
                            void update(selectedRow, "", "DELETE", undefined);
                          }}
                        >
                          确认删除
                        </Button>
                        <Button
                          variant="outline"
                          type="button"
                          disabled={op.pending}
                          onClick={() => setConfirmDelete(false)}
                        >
                          取消删除
                        </Button>
                      </>
                    ) : (
                      <Button
                        className="material-preview__delete"
                        variant="ghost"
                        type="button"
                        disabled={blocked || selectedRow.revision < 1}
                        onClick={() => setConfirmDelete(true)}
                      >
                        删除
                      </Button>
                    ))}
                </div>
              </>
            ) : (
              <p role="status">素材已不可用，请关闭详情并重新加载。</p>
            )}
          </div>
        </Dialog>
      )}
    </section>
  );
}
