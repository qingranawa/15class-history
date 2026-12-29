import { useRef, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Checkbox, Select, Textarea } from "@/components/ui/controls";
import { ErrorState } from "@/components/ui/states";
import { ApiError } from "@/api/client";
import {
  EditorQueryState,
  queryData,
  useEditor,
  useEditorQuery,
  writeError,
} from "@/features/editorial/lifecycle";
import {
  adminComments,
  commentAdminConfig,
  commentStatuses,
  ownComment,
  type OwnComment,
} from "@/features/records/comment-contract";
import "./access-workspace.css";
import "./admin-directory-table.css";
import "./comment-moderation.css";

const endpoint = "/api/record-comments/admin";
type Status = keyof typeof commentStatuses;
type Review = OwnComment & { can_moderate: boolean };

function ReviewForm({
  item,
  close,
  reload,
}: {
  item: Review;
  close: () => void;
  reload: () => Promise<boolean>;
}) {
  const {
    read,
    runPending,
    beginFormSave,
    commitFormSave,
    hasNewerFormChanges,
    markDirty,
  } = useEditor();
  const lock = useRef(false);
  const attempt = useRef<{ body: string; key: string } | null>(null);
  const [confirmed, setConfirmed] = useState(false);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  async function review(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const action = (event.nativeEvent as SubmitEvent).submitter?.getAttribute(
      "value",
    );
    if (
      (action !== "approve" && action !== "reject") ||
      !item.can_moderate ||
      busy ||
      lock.current
    )
      return;
    if (
      (action === "approve" && !confirmed) ||
      (action === "reject" && !reason.trim())
    )
      return;
    if (
      !window.confirm(
        action === "approve" ? "确认将这条评论公开？" : "确认拒绝这条评论？",
      )
    )
      return;
    lock.current = true;
    const submitted = beginFormSave(event.currentTarget);
    setBusy(true);
    setError("");
    setMessage("");
    try {
      await runPending(async () => {
        const body = JSON.stringify({
          action,
          reason: reason.trim(),
          ...(action === "approve" ? { review_confirmed: true } : {}),
        });
        if (attempt.current && attempt.current.body !== body)
          throw new Error("此前审核结果待核对");
        attempt.current ??= { body, key: crypto.randomUUID() };
        const result = await read(
          `${endpoint}/${encodeURIComponent(String(item.id))}`,
          ownComment,
          {
            method: "PUT",
            headers: {
              "If-Match": `"${item.revision}"`,
              "Idempotency-Key": attempt.current.key,
            },
            body,
          },
        );
        if (
          result.id !== item.id ||
          result.record_id !== item.record_id ||
          result.revision <= item.revision ||
          result.status !== (action === "approve" ? "approved" : "rejected") ||
          !(await reload())
        )
          throw new Error("审核结果待核对");
        if (hasNewerFormChanges(submitted) || !commitFormSave(submitted))
          throw new Error("后续修改未保存");
        attempt.current = null;
        setMessage(action === "approve" ? "审核通过。" : "已拒绝。");
      });
    } catch (cause) {
      if (
        cause instanceof ApiError &&
        cause.status < 500 &&
        cause.status !== 409
      )
        attempt.current = null;
      setError(
        cause instanceof ApiError
          ? writeError(cause)
          : "审核结果尚待核对。请保留原意见，重试同一审核操作。",
      );
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  return (
    <form
      className="comment-moderation__review"
      onSubmit={(event) => void review(event)}
    >
      <p>
        史事 #{item.record_id} · {item.author}
      </p>
      <p>{item.text}</p>
      <label>
        审核意见
        <Textarea
          value={reason}
          maxLength={500}
          onChange={(event) => {
            setReason(event.currentTarget.value);
            markDirty();
          }}
          disabled={busy}
        />
      </label>
      <label className="comment-moderation__confirm">
        <Checkbox
          checked={confirmed}
          disabled={busy}
          onChange={(event) => {
            setConfirmed(event.currentTarget.checked);
            markDirty();
          }}
        />{" "}
        已独立核查内容适当、无不应公开的个人信息、无冒充他人
      </label>
      <div className="comment-moderation__actions">
        <Button
          type="submit"
          value="approve"
          disabled={busy || !confirmed || !!message}
        >
          通过并公开
        </Button>
        <Button
          type="submit"
          value="reject"
          variant="outline"
          disabled={busy || !reason.trim() || !!message}
        >
          拒绝评论
        </Button>
        <Button type="button" variant="outline" disabled={busy} onClick={close}>
          关闭
        </Button>
      </div>
      {error && <p role="alert">{error}</p>}
      {message && <p role="status">{message}</p>}
    </form>
  );
}

export function CommentModerationWorkspace() {
  const { confirmDiscard } = useEditor();
  const [status, setStatus] = useState<Status>("pending");
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<Review | null>(null);
  const config = useEditorQuery(
    ["comment-config"],
    endpoint + "/config",
    commentAdminConfig,
    true,
    0,
  );
  const list = useEditorQuery(
    ["comment-list", status, page],
    `${endpoint}?status=${status}&page=${page}&page_size=20`,
    adminComments,
    true,
    0,
  );
  const settings = !config.isError ? queryData(config) : undefined;
  const result = queryData(list);
  return (
    <section
      className="comment-moderation"
      aria-labelledby="comment-moderation-title"
    >
      <header>
        <h1 id="comment-moderation-title">评论审议</h1>
        <p>雁过留声 · 评论公开前进行独立审核，不显示真实账号或姓名。</p>
      </header>
      {config.isError ? (
        <ErrorState
          title="运营配置不可读取"
          onRetry={() => void config.refetch()}
        />
      ) : settings ? (
        <p role="status">
          {settings.policy_approved &&
          settings.enabled &&
          settings.moderation_enabled
            ? "评论运营及审核政策已启用。"
            : "当前评论运营或审核政策尚未启用，不可自行开放。"}{" "}
          {settings.posting_open ? "接收评论中。" : "当前暂停接收评论。"}
        </p>
      ) : (
        <p role="status">正在读取评论运营状态…</p>
      )}
      <label>
        审核状态
        <Select
          value={status}
          onChange={(event) => {
            if (!confirmDiscard()) return;
            setStatus(event.currentTarget.value as Status);
            setPage(1);
            setSelected(null);
          }}
        >
          {Object.entries(commentStatuses).map(([key, label]) => (
            <option key={key} value={key}>
              {label}
            </option>
          ))}
        </Select>
      </label>
      {!result ? (
        <EditorQueryState query={list} label="评论列表" />
      ) : (
        <>
          <p>
            待审核 {result.statistics.pending} · 已公开{" "}
            {result.statistics.approved} · 未通过 {result.statistics.rejected} ·
            已撤回 {result.statistics.withdrawn}
          </p>
          {result.items.length === 0 ? (
            <p>当前无相应评论。</p>
          ) : (
            <div
              className="access-workspace__scroll admin-directory-table"
              role="region"
              aria-label="评论审议列表"
              tabIndex={0}
            >
              <table>
                <thead>
                  <tr>
                    <th>史事</th>
                    <th>署名</th>
                    <th>评论</th>
                    <th>状态</th>
                    <th>操作</th>
                  </tr>
                </thead>
                <tbody>
                  {result.items.map((item) => (
                    <tr key={item.id}>
                      <td>#{item.record_id}</td>
                      <td>{item.author}</td>
                      <td className="comment-moderation__text">{item.text}</td>
                      <td>{commentStatuses[item.status]}</td>
                      <td>
                        {result.can_moderate &&
                        item.can_moderate &&
                        settings?.moderation_enabled ? (
                          <Button
                            variant="outline"
                            type="button"
                            onClick={() => {
                              if (confirmDiscard()) setSelected(item);
                            }}
                          >
                            审核
                          </Button>
                        ) : (
                          "不可审核"
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <nav
            className="comment-moderation__actions"
            aria-label="评论审议列表分页"
          >
            <Button
              variant="outline"
              disabled={page <= 1}
              onClick={() => {
                if (!confirmDiscard()) return;
                setPage(page - 1);
                setSelected(null);
              }}
            >
              上一页
            </Button>
            <span>第 {page} 页</span>
            <Button
              variant="outline"
              disabled={20 * page >= result.total}
              onClick={() => {
                if (!confirmDiscard()) return;
                setPage(page + 1);
                setSelected(null);
              }}
            >
              下一页
            </Button>
          </nav>
        </>
      )}
      {selected && result?.can_moderate && settings?.moderation_enabled && (
        <ReviewForm
          key={String(selected.id)}
          item={selected}
          reload={async () => (await list.refetch()).isSuccess}
          close={() => {
            if (!confirmDiscard()) return;
            setSelected(null);
            void list.refetch();
          }}
        />
      )}
    </section>
  );
}
