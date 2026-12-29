import { useState, useRef, type FormEvent } from "react";
import { Link } from "react-router";
import { Button } from "@/components/ui/button";
import { FormField, Input, Textarea } from "@/components/ui/controls";
import { Dialog } from "@/components/ui/dialog";
import {
  EditorQueryState,
  useEditor,
  useEditorQuery,
} from "@/features/editorial/lifecycle";
import { PublicationBody } from "./PublicationBody";
import { publicationError, toIso } from "./PublicationEditor";
import {
  actionLabels,
  auditListSchema,
  displayDate,
  downloadSchema,
  effects,
  formalActions,
  hasAction,
  kinds,
  publicPath,
  publicationSchema,
  recordPath,
  relationKinds,
  relationTypes,
  statuses,
  versionListSchema,
  visibilities,
  type Publication,
  type PublicationAction,
} from "./publication-admin-data";

const allowedMime = [
  "application/pdf",
  "text/plain",
  "image/png",
  "image/jpeg",
];
const maximumBytes = 256 * 1024;
function encodeBytes(bytes: Uint8Array) {
  let text = "";
  for (let i = 0; i < bytes.length; i += 8192)
    text += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(text);
}

function Attachments({ row }: { row: Publication }) {
  const editor = useEditor();
  const [file, setFile] = useState<File | null>(null);
  const fileGuard = useEditor();
  const [uploadBlocked, setUploadBlocked] = useState(false);
  const uploadPending = useRef<{
    token: ReturnType<typeof fileGuard.beginFormSave>;
    expected: File;
    knownIds: string[];
    revision: number;
  } | null>(null);
  async function verifyAttachment() {
    const pending = uploadPending.current;
    if (!pending) throw new Error("没有待核对的附件提交。");
    const actual = await editor.read(
      recordPath(row.kind, row.id),
      publicationSchema,
    );
    if (
      actual.id !== row.id ||
      actual.revision <= pending.revision ||
      actual.attachments.filter(
        (item) =>
          !pending.knownIds.includes(item.id) &&
          item.filename === pending.expected.name &&
          item.mime === pending.expected.type &&
          item.size === pending.expected.size,
      ).length !== 1
    )
      throw new Error("附件保存结果尚未核对，请重新读取。");
    if (!fileGuard.commitFormSave(pending.token))
      throw new Error("提交时附件已核对，后来选择的文件仍保留。");
    fileGuard.clearManualDirty();
    uploadPending.current = null;
    setUploadBlocked(false);
    setFile(null);
    if (uploadKey.current) uploadKey.current.value = "";
    editor.refreshQueries();
  }
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const lock = useRef(false);
  const uploadKey = useRef<HTMLInputElement>(null);
  const [remove, setRemove] = useState<
    Publication["attachments"][number] | null
  >(null);
  const path = recordPath(row.kind, row.id) + "/attachments";
  async function run(action: () => Promise<void>, success: string) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setNotice("");
    try {
      await editor.runPending(action);
      setNotice(success);
    } catch (e) {
      if (uploadPending.current) setUploadBlocked(true);
      setNotice(publicationError(e));
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  async function upload(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!file || uploadBlocked || !hasAction(row, "upload_attachment")) return;
    if (
      !allowedMime.includes(file.type) ||
      file.size < 1 ||
      file.size > maximumBytes ||
      row.attachments.length >= 4
    ) {
      setNotice(
        "仅可上传最多4个小型PDF、纯文本、PNG或JPEG文件；每项不超过256KiB。",
      );
      return;
    }
    fileGuard.markManualDirty();
    uploadPending.current = {
      token: fileGuard.beginFormSave(event.currentTarget),
      expected: file,
      knownIds: row.attachments.map((item) => item.id),
      revision: row.revision,
    };
    await run(async () => {
      const content_base64 = encodeBytes(
        new Uint8Array(await file.arrayBuffer()),
      );
      await editor.write(
        path,
        "POST",
        { filename: file.name, mime: file.type, content_base64 },
        row.revision,
        true,
      );
      setUploadBlocked(true);
      await verifyAttachment();
    }, "附件已由服务端保存并核对。");
  }
  async function download(item: Publication["attachments"][number]) {
    await run(async () => {
      const result = await editor.read(
        path + "/" + encodeURIComponent(item.id) + "?format=base64",
        downloadSchema,
      );
      if (
        result.id !== item.id ||
        result.filename !== item.filename ||
        result.mime !== item.mime ||
        result.size !== item.size ||
        item.size > maximumBytes ||
        result.data_base64.length > Math.ceil(item.size / 3) * 4 + 4
      )
        throw new Error("附件标识、格式或大小不一致。");
      const bytes = Uint8Array.from(atob(result.data_base64), (c) =>
        c.charCodeAt(0),
      );
      if (bytes.length !== item.size) throw new Error("附件大小校验失败。");
      const url = URL.createObjectURL(
        new Blob([bytes], { type: "application/octet-stream" }),
      );
      const a = document.createElement("a");
      a.href = url;
      a.download =
        item.filename.replace(/[\\/\x00-\x1f]/g, "_").slice(0, 180) ||
        "attachment";
      a.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    }, "附件下载已准备。");
  }
  return (
    <section
      className="publication-form-section"
      aria-labelledby="publication-attachments-title"
    >
      <h3 id="publication-attachments-title">附件</h3>
      {row.attachments.length ? (
        <ul className="publication-attachments">
          {row.attachments.map((item) => (
            <li key={item.id}>
              <div>
                <strong>{item.filename}</strong>
                <small>
                  {item.mime} · {Math.ceil(item.size / 1024)} KiB
                </small>
              </div>
              <div className="publication-actions">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={busy}
                  onClick={() => void download(item)}
                >
                  下载附件
                </Button>
                {hasAction(row, "delete_attachment") && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={busy}
                    onClick={() => setRemove(item)}
                  >
                    移除
                  </Button>
                )}
              </div>
            </li>
          ))}
        </ul>
      ) : (
        <p>暂无附件。</p>
      )}
      {hasAction(row, "upload_attachment") && row.attachments.length < 4 && (
        <form className="publication-upload" onSubmit={upload}>
          <FormField
            label="选择附件"
            hint="PDF、文本、PNG、JPEG；每项≤256KiB，最多4项。"
          >
            <Input
              ref={uploadKey}
              type="file"
              accept={allowedMime.join(",")}
              disabled={busy || uploadBlocked}
              onChange={(e) => {
                const next = e.currentTarget.files?.[0] ?? null;
                setFile(next);
                if (next) fileGuard.markManualDirty();
                else fileGuard.clearManualDirty();
              }}
            />
          </FormField>
          <Button type="submit" disabled={!file || busy || uploadBlocked}>
            上传附件
          </Button>
          {uploadBlocked && (
            <>
              <Button
                type="button"
                variant="outline"
                disabled={busy}
                onClick={() => void run(verifyAttachment, "附件结果已核对。")}
              >
                重新核对附件
              </Button>
              <Button
                type="button"
                variant="outline"
                disabled={busy}
                onClick={() => {
                  if (
                    window.confirm(
                      "附件提交结果尚待核对，确定放弃本地待提交文件？此操作不删除已保存附件。",
                    )
                  ) {
                    uploadPending.current = null;
                    fileGuard.clearManualDirty();
                    setUploadBlocked(false);
                    setFile(null);
                    if (uploadKey.current) uploadKey.current.value = "";
                  }
                }}
              >
                放弃本地文件
              </Button>
            </>
          )}
        </form>
      )}
      {notice && <p role="status">{notice}</p>}
      <Dialog
        title="移除草稿附件"
        open={!!remove}
        onOpenChange={(open) => {
          if (!open && !busy) setRemove(null);
        }}
      >
        {remove && (
          <>
            <p>确认移除附件“{remove.filename}”？</p>
            <div className="publication-actions">
              <Button
                type="button"
                variant="outline"
                disabled={busy}
                onClick={() => setRemove(null)}
              >
                取消
              </Button>
              <Button
                type="button"
                variant="destructive"
                disabled={busy}
                onClick={() =>
                  void run(async () => {
                    if (!hasAction(row, "delete_attachment")) return;
                    await editor.write(
                      path + "/" + encodeURIComponent(remove.id),
                      "DELETE",
                      undefined,
                      row.revision,
                    );
                    setRemove(null);
                  }, "附件已移除。")
                }
              >
                确认移除
              </Button>
            </div>
          </>
        )}
      </Dialog>
    </section>
  );
}

function History({ row }: { row: Publication }) {
  const [open, setOpen] = useState(false);
  const path = recordPath(row.kind, row.id);
  const versions = useEditorQuery(
    ["publication-history", row.kind, row.id],
    path + "/versions",
    versionListSchema,
    open,
    0,
  );
  const audit = useEditorQuery(
    ["publication-audit", row.kind, row.id],
    path + "/audit",
    auditListSchema,
    open,
    0,
  );
  return (
    <section className="publication-form-section">
      <div className="publication-heading">
        <h3>版本与审计历史</h3>
        <Button
          type="button"
          variant="outline"
          size="sm"
          aria-expanded={open}
          onClick={() => setOpen((v) => !v)}
        >
          {open ? "收起" : "查看历史"}
        </Button>
      </div>
      {open && (
        <>
          <h4>内容版本</h4>
          {versions.isSuccess ? (
            <ul className="publication-history">
              {versions.data.items.map((item) => (
                <li key={item.version_id}>
                  <details>
                    <summary>
                      修订 {item.revision} ·{" "}
                      {actionLabels[item.action as PublicationAction] ??
                        item.action}{" "}
                      · {displayDate(item.created_at)}
                    </summary>
                    <p>
                      {item.snapshot.title} · {statuses[item.snapshot.status]} ·{" "}
                      {effects[item.snapshot.effect_status]}
                    </p>
                    <PublicationBody value={item.snapshot.body} />
                  </details>
                </li>
              ))}
            </ul>
          ) : (
            <EditorQueryState query={versions} label="版本历史" />
          )}
          {versions.isSuccess && !versions.data.items.length && (
            <p>暂无历史版本。</p>
          )}
          <h4>操作审计</h4>
          {audit.isSuccess ? (
            <ul className="publication-history">
              {audit.data.items.map((item) => (
                <li key={item.id}>
                  <strong>
                    {actionLabels[item.action as PublicationAction] ??
                      item.action}
                  </strong>{" "}
                  · 修订 {item.revision} · {displayDate(item.at)}
                  {item.actor_id !== null && (
                    <small>操作者编号 {item.actor_id}</small>
                  )}
                  {item.reason && <p>{item.reason}</p>}
                  {item.authority_reference && (
                    <p>授权依据：{item.authority_reference}</p>
                  )}
                </li>
              ))}
            </ul>
          ) : (
            <EditorQueryState query={audit} label="审计历史" />
          )}
          {audit.isSuccess && !audit.data.items.length && <p>暂无审计记录。</p>}
        </>
      )}
    </section>
  );
}

function ActionDialog({
  row,
  action,
  close,
  onDone,
}: {
  row: Publication;
  action: PublicationAction;
  close: () => void;
  onDone: () => void;
}) {
  const editor = useEditor();
  const [reason, setReason] = useState("");
  const [authority, setAuthority] = useState("");
  const [schedule, setSchedule] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [blocked, setBlocked] = useState(false);
  const pending = useRef<ReturnType<typeof editor.beginFormSave> | null>(null);
  const changed = !!reason || !!authority || !!schedule;
  function closeAction() {
    if (busy) return;
    if (
      (changed || blocked) &&
      !window.confirm("当前正式操作尚未确认，确定放弃本地输入吗？")
    )
      return;
    editor.clearManualDirty();
    close();
  }
  function mark(next: string, others: string[]) {
    if (next || others.some(Boolean)) editor.markManualDirty();
    else editor.clearManualDirty();
  }
  async function verifyAction() {
    if (!pending.current) throw new Error("没有待核对的正式操作。");
    const path = recordPath(row.kind, row.id);
    const [detail, audit] = await Promise.all([
      editor.read(path, publicationSchema),
      editor.read(path + "/audit", auditListSchema),
    ]);
    if (
      detail.id !== row.id ||
      detail.revision <= row.revision ||
      !audit.items.some(
        (item) =>
          item.revision === row.revision + 1 &&
          item.action === action &&
          item.actor_id === editor.identity.id,
      )
    )
      throw new Error(
        "正式操作尚未获得服务器修订及审计记录的核对，请重新读取。",
      );
    if (!editor.commitFormSave(pending.current))
      throw new Error("提交时的操作已核对，后续修改仍需处理。");
    editor.clearManualDirty();
    pending.current = null;
    setBlocked(false);
    editor.refreshQueries();
    onDone();
    close();
  }
  const formal = formalActions.has(action);
  const requiresReference =
    formal && row.kind === "document" && !["pin", "unpin"].includes(action);
  const requiresReason = [
    "reject",
    "correct",
    "withdraw",
    "revise",
    "repeal",
    "suspend",
  ].includes(action);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || blocked || !hasAction(row, action)) return;
    setBusy(true);
    setError("");
    try {
      if (
        requiresReference &&
        !/^[A-Za-z0-9_.-]{8,120}$/.test(authority.trim())
      )
        throw new Error(
          "请填写8–120位字母、数字、点、下划线或连字符的真实授权编号。",
        );
      if (requiresReason && !reason.trim())
        throw new Error("请填写本次正式操作原因。");
      const publish_at = action === "schedule" ? toIso(schedule) : null;
      if (
        action === "schedule" &&
        (!publish_at || new Date(publish_at).valueOf() <= Date.now())
      )
        throw new Error("定时发布时间应晚于当前时间。");
      editor.markManualDirty();
      pending.current = editor.beginFormSave(event.currentTarget);
      await editor.runPending(async () => {
        await editor.write(
          recordPath(row.kind, row.id) + "/action",
          "POST",
          {
            action,
            ...(reason.trim() ? { reason: reason.trim() } : {}),
            ...(requiresReference
              ? { authority_reference: authority.trim() }
              : {}),
            ...(publish_at ? { publish_at } : {}),
          },
          row.revision,
          true,
        );
        await verifyAction();
      });
    } catch (e) {
      if (pending.current) setBlocked(true);
      setError(publicationError(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Dialog
      title={actionLabels[action]}
      open
      onOpenChange={(open) => {
        if (!open && !busy) closeAction();
      }}
    >
      <form className="publication-form-section" onSubmit={submit}>
        <p>
          对象：{row.title} · 修订 {row.revision}
        </p>
        {formal && (
          <p>
            此操作影响正式发布、管理状态或效力，最终由服务端核验经批准的授权依据及正式程序。
          </p>
        )}
        {action === "correct" || action === "revise" ? (
          <p>开启新的草稿修订，保留上一正式版本。</p>
        ) : null}
        {requiresReference && (
          <FormField
            label="真实授权依据"
            hint="填入真实授权记录编号（8–120位字母、数字、点、下划线或连字符），不自动产生授权。"
          >
            <Input
              required
              maxLength={120}
              pattern="[A-Za-z0-9_.-]{8,120}"
              value={authority}
              disabled={busy || blocked}
              onChange={(e) => {
                const next = e.currentTarget.value;
                setAuthority(next);
                mark(next, [reason, schedule]);
              }}
            />
          </FormField>
        )}
        {action === "schedule" && (
          <FormField label="计划发布时间">
            <Input
              type="datetime-local"
              required
              value={schedule}
              disabled={busy || blocked}
              onChange={(e) => {
                const next = e.currentTarget.value;
                setSchedule(next);
                mark(next, [reason, authority]);
              }}
            />
          </FormField>
        )}
        <FormField label={requiresReason ? "原因（必填）" : "说明（选填）"}>
          <Textarea
            value={reason}
            required={requiresReason}
            rows={3}
            maxLength={600}
            disabled={busy || blocked}
            onChange={(e) => {
              const next = e.currentTarget.value;
              setReason(next);
              mark(next, [authority, schedule]);
            }}
          />
        </FormField>
        {error && <p role="alert">{error}</p>}
        <div className="publication-actions">
          <Button
            type="button"
            variant="outline"
            disabled={busy}
            onClick={closeAction}
          >
            取消
          </Button>
          {blocked && (
            <Button
              type="button"
              variant="outline"
              disabled={busy}
              onClick={() => {
                setBusy(true);
                void editor
                  .runPending(verifyAction)
                  .catch((e) => setError(publicationError(e)))
                  .finally(() => setBusy(false));
              }}
            >
              重新核对操作
            </Button>
          )}
          <Button
            type="submit"
            disabled={busy || blocked || !hasAction(row, action)}
          >
            {busy ? "正在提交…" : "确认" + actionLabels[action]}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

export function PublicationDetail({
  row,
  onBack,
  onEdit,
  onRefresh,
}: {
  row: Publication;
  onBack: () => void;
  onEdit: () => void;
  onRefresh: () => void;
}) {
  const [action, setAction] = useState<PublicationAction | null>(null);
  const [notice, setNotice] = useState("");
  const actions = Object.keys(actionLabels).filter((a) =>
    hasAction(row, a),
  ) as PublicationAction[];
  return (
    <article className="publication-detail">
      <div className="publication-heading">
        <div>
          <p>
            {kinds[row.kind]} · {row.id}
          </p>
          <h2>{row.title}</h2>
        </div>
        <div className="publication-actions">
          <Button type="button" variant="outline" onClick={onBack}>
            返回列表
          </Button>
          {hasAction(row, "edit") && (
            <Button type="button" onClick={onEdit}>
              编辑草稿
            </Button>
          )}
        </div>
      </div>
      <section className="publication-form-section publication-action-panel">
        <h3>当前可办理事项</h3>
        <p>
          当前：{statuses[row.status]} · 修订 {row.revision}
          。请先查阅正文和历史，再办理审核、发布或效力操作。
        </p>
        <a className="text-link" href="#publication-preview">
          查看正文预览
        </a>
        {row.status === "published" && (
          <Button asChild variant="outline">
            <Link to={publicPath(row.kind, row.id)}>查看发布页</Link>
          </Button>
        )}
        {actions.length ? (
          <div className="publication-actions">
            {actions.map((a) => (
              <Button
                key={a}
                type="button"
                variant={
                  ["submit", "approve", "publish"].includes(a)
                    ? "default"
                    : ["withdraw", "repeal", "suspend"].includes(a)
                      ? "destructive"
                      : "outline"
                }
                onClick={() => setAction(a)}
              >
                {actionLabels[a]}
              </Button>
            ))}
          </div>
        ) : (
          <p>当前状态或账户没有可执行的流程操作。</p>
        )}
        {notice && <p role="status">{notice}</p>}
      </section>
      <dl className="publication-meta">
        <div>
          <dt>文号</dt>
          <dd>{row.number || "—"}</dd>
        </div>
        <div>
          <dt>分类</dt>
          <dd>{row.category_name || "未分类"}</dd>
        </div>
        <div>
          <dt>发布状态</dt>
          <dd>{statuses[row.status]}</dd>
        </div>
        <div>
          <dt>文件效力</dt>
          <dd>
            {row.kind === "document" && !row.effect_applicable
              ? "不适用"
              : effects[row.effect_status]}
          </dd>
        </div>
        <div>
          <dt>访问范围</dt>
          <dd>{visibilities[row.visibility]}</dd>
        </div>
        <div>
          <dt>版本修订</dt>
          <dd>{row.revision}</dd>
        </div>
        <div>
          <dt>发文机构</dt>
          <dd>{row.issuer}</dd>
        </div>
        <div>
          <dt>签发者或职务</dt>
          <dd>{row.signatory || "—"}</dd>
        </div>
        <div>
          <dt>发文日期</dt>
          <dd>{row.issue_date || "—"}</dd>
        </div>
        <div>
          <dt>计划发布时间</dt>
          <dd>{displayDate(row.publish_at)}</dd>
        </div>
        <div>
          <dt>实际发布时间</dt>
          <dd>{displayDate(row.published_at)}</dd>
        </div>
        <div>
          <dt>计划生效／失效</dt>
          <dd>
            {displayDate(row.effective_from)} ／ {displayDate(row.expires_at)}
          </dd>
        </div>
        <div>
          <dt>标记</dt>
          <dd>
            {[row.important ? "重要" : "", row.pinned ? "置顶" : ""]
              .filter(Boolean)
              .join(" · ") || "普通"}
          </dd>
        </div>
      </dl>
      {row.summary && (
        <section className="publication-form-section">
          <h3>摘要</h3>
          <p>{row.summary}</p>
        </section>
      )}
      <section className="publication-paper" id="publication-preview">
        <h3>正文预览</h3>
        <PublicationBody value={row.body} />
      </section>
      <section className="publication-form-section">
        <h3>关联材料</h3>
        {row.relations.length ? (
          <ul>
            {row.relations.map((r, index) => (
              <li key={r.kind + ":" + r.target_id + ":" + index}>
                <Link
                  className="text-link"
                  to={
                    r.kind === "clause"
                      ? "/principle"
                      : r.kind === "record"
                        ? "/records/" + encodeURIComponent(r.target_id)
                        : publicPath(r.kind, r.target_id)
                  }
                >
                  {relationKinds[r.kind]} ·{" "}
                  {r.relation_type
                    ? relationTypes[r.relation_type] + " · "
                    : ""}
                  {r.label || r.target_id}
                </Link>
              </li>
            ))}
          </ul>
        ) : (
          <p>暂无关联材料。</p>
        )}
      </section>
      <Attachments row={row} />
      <History row={row} />
      {action && (
        <ActionDialog
          key={row.revision + ":" + action}
          row={row}
          action={action}
          close={() => setAction(null)}
          onDone={() => {
            setNotice("操作已由服务端确认，现重新读取。");
            onRefresh();
          }}
        />
      )}
    </article>
  );
}
