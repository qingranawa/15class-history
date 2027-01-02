import {
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type SyntheticEvent,
} from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router";
import { createPortal } from "react-dom";
import { Dialog } from "@/components/ui/dialog";
import { Feather } from "lucide-react";
import { createApiClient, ApiError } from "@/api/client";
import { useSession } from "@/session/session-context";
import { Button } from "@/components/ui/button";
import { Checkbox, Input, Textarea } from "@/components/ui/controls";
import { confirmPublicComments } from "./comment-visibility";
import {
  commentStatuses,
  commentWithdrawal,
  ownComment,
  ownComments,
  publicComments,
  type OwnComment,
} from "./comment-contract";
import type { ArchiveDetail } from "./record-detail-data";
import "./archive-parity.css";

const endpoint = "/api/record-comments";
const anonymous = createApiClient({
  fetcher: (path, init) => fetch(path, { ...init, credentials: "omit" }),
});
const path = (record: number, page: number, own = false) =>
  `${endpoint}${own ? "/mine" : ""}?record_id=${record}&page=${page}&page_size=20`;

function CommentTime({ value }: { value: string }) {
  // SQLite datetime('now') returns UTC without a timezone suffix; never let
  // the browser interpret that D1 value as a local wall-clock time.
  const normalized = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}(?:\.\d+)?$/.test(
    value,
  )
    ? value.replace(" ", "T") + "Z"
    : value;
  const date = new Date(normalized);
  if (!Number.isFinite(date.getTime())) return <span>时间未知</span>;
  return (
    <time dateTime={date.toISOString()}>{date.toLocaleString("zh-CN")}</time>
  );
}

function Pages({
  name,
  page,
  total,
  onPage,
}: {
  name: string;
  page: number;
  total: number;
  onPage: (page: number) => void;
}) {
  if (total <= 20 && page === 1) return null;
  return (
    <nav className="archive-comment-pagination" aria-label={name}>
      <Button
        variant="outline"
        type="button"
        disabled={page === 1}
        onClick={() => onPage(page - 1)}
      >
        上一页
      </Button>
      <span>
        第 {page} 页，共 {Math.max(1, Math.ceil(total / 20))} 页
      </span>
      <Button
        variant="outline"
        type="button"
        disabled={page * 20 >= total}
        onClick={() => onPage(page + 1)}
      >
        下一页
      </Button>
    </nav>
  );
}

export function OnlineComments({ detail }: { detail: ArchiveDetail }) {
  const { snapshot, request } = useSession();
  const record = detail.record.id;
  const cache = useQueryClient();
  const scope = [
    "record-comments",
    snapshot.epoch,
    snapshot.identity?.id ?? null,
    record,
  ] as const;
  const [page, setPage] = useState(1);
  const [ownPage, setOwnPage] = useState(1);
  const [age, setAge] = useState<"unknown" | "adult" | "minor">("unknown");
  const [consent, setConsent] = useState(false);
  const [acceptedNotice, setAcceptedNotice] = useState("");
  const [confirmationOpen, setConfirmationOpen] = useState(false);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const focusRequested = useRef(false);
  const [draft, setDraft] = useState("");
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const inFlight = useRef<AbortController | null>(null);
  const retry = useRef<{ payload: string; key: string } | null>(null);
  const authenticated = snapshot.status === "authenticated" && !!request;
  const eligible =
    detail.record.access_level === 0 &&
    detail.versions.length > 0 &&
    detail.versions.every(
      (version) => version.access_level === 0 && version.status === "published",
    );
  const proof = useQuery({
    queryKey: [...scope, "public-proof"],
    enabled: eligible && snapshot.status !== "restoring",
    gcTime: 0,
    staleTime: 0,
    queryFn: ({ signal }) => confirmPublicComments(detail, signal),
  });
  const verified = eligible && proof.data === true && !proof.isError;
  const list = useQuery({
    queryKey: [...scope, "public", page],
    enabled: verified,
    gcTime: 0,
    staleTime: 0,
    retry: false,
    queryFn: ({ signal }) =>
      anonymous.request(path(record, page), publicComments, { signal }),
  });
  const publicList = !list.isError && verified ? list.data : undefined;
  const mine = useQuery({
    queryKey: [...scope, "mine", ownPage],
    enabled: verified && !!publicList && authenticated,
    gcTime: 0,
    staleTime: 0,
    retry: false,
    queryFn: ({ signal }) =>
      request!(path(record, ownPage, true), ownComments, { signal }),
  });
  const permitted =
    !!publicList?.enabled &&
    !!publicList.posting_open &&
    authenticated &&
    !mine.isError &&
    mine.data?.can_post === true;
  const notice = publicList?.notice_version ?? "";
  const consentCurrent =
    !confirmationOpen && consent && acceptedNotice === notice && !!notice;

  function closeConfirmation() {
    setConfirmationOpen(false);
    setAge("unknown");
    setConsent(false);
    setAcceptedNotice("");
  }

  function confirmEligibility() {
    if (
      !permitted ||
      age !== "adult" ||
      !consent ||
      acceptedNotice !== notice ||
      !notice ||
      !publicList?.privacy_notice
    )
      return;
    focusRequested.current = true;
    setAcceptedNotice(notice);
    setConfirmationOpen(false);
  }

  useEffect(() => {
    if (confirmationOpen || !consentCurrent || !focusRequested.current) return;
    focusRequested.current = false;
    const frame = requestAnimationFrame(() => inputRef.current?.focus());
    return () => cancelAnimationFrame(frame);
  }, [confirmationOpen, consentCurrent]);

  useEffect(() => {
    const operation = () => {
      if (document.visibilityState === "hidden") inFlight.current?.abort();
    };
    document.addEventListener("visibilitychange", operation);
    return () => {
      inFlight.current?.abort();
      document.removeEventListener("visibilitychange", operation);
    };
  }, []);
  useEffect(() => {
    if (
      !eligible ||
      proof.data === false ||
      (notice && acceptedNotice && acceptedNotice !== notice)
    ) {
      setConsent(false);
      setAge("unknown");
      setConfirmationOpen(false);
      setDraft("");
      retry.current = null;
    }
  }, [eligible, proof.data, notice, acceptedNotice]);

  async function mutate(
    operation: string,
    body: object | undefined,
    revision?: number,
  ) {
    if (!request || inFlight.current) return null;
    const serialized = JSON.stringify([operation, body, revision]);
    if (retry.current && retry.current.payload !== serialized) {
      setError("上次评论操作结果尚待核对，请保留原提交内容并重试同一操作。");
      return null;
    }
    retry.current ??= { payload: serialized, key: crypto.randomUUID() };
    const controller = new AbortController();
    inFlight.current = controller;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const headers = new Headers({ "Idempotency-Key": retry.current.key });
      if (revision !== undefined) headers.set("If-Match", `"${revision}"`);
      const init = {
        method: "POST",
        headers,
        signal: controller.signal,
        ...(body ? { body: JSON.stringify(body) } : {}),
      };
      const result =
        operation === endpoint
          ? await request(operation, ownComment, init)
          : await request(operation, commentWithdrawal, init);
      if (controller.signal.aborted) return null;
      if ("record_id" in result && result.record_id !== record)
        throw new Error("评论响应与当前史事不符");
      // Verify the response is for the exact action; retain its idempotency
      // identity if the read-back fails or does not confirm this mutation.
      if (
        operation === endpoint &&
        (!("record_id" in result) || result.record_id !== record)
      )
        throw new Error("评论响应不一致");
      if (
        operation !== endpoint &&
        (result.status !== "withdrawn" ||
          !operation.endsWith("/" + result.id + "/withdraw") ||
          revision === undefined ||
          result.revision <= revision)
      )
        throw new Error("撤回结果不一致");
      const readback = await mine.refetch();
      if (controller.signal.aborted) return null;
      const matched =
        readback.isSuccess &&
        readback.data.items.some(
          (item) =>
            item.id === result.id &&
            item.status === result.status &&
            item.revision === result.revision,
        );
      // The owner list may be paged; reload page 1 for a new submitted comment.
      if (!matched && operation === endpoint) {
        const first = await request(path(record, 1, true), ownComments, {
          signal: controller.signal,
        });
        if (
          !first.items.some(
            (item) =>
              item.id === result.id &&
              item.status === result.status &&
              item.revision === result.revision,
          )
        )
          throw new Error("评论登记待核对");
      } else if (!matched) throw new Error("撤回登记待核对");
      if (controller.signal.aborted) return null;
      retry.current = null;
      void cache.invalidateQueries({ queryKey: scope });
      return result;
    } catch (cause) {
      if (!controller.signal.aborted) {
        if (
          cause instanceof ApiError &&
          cause.status < 500 &&
          cause.status !== 409
        )
          retry.current = null;
        setError(
          cause instanceof ApiError
            ? cause.message
            : "请求未确认，请保留内容后重试。",
        );
        if (cause instanceof ApiError && cause.status === 409)
          void cache.invalidateQueries({ queryKey: scope });
      }
      return null;
    } finally {
      if (inFlight.current === controller) {
        inFlight.current = null;
        setBusy(false);
      }
    }
  }
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!permitted || busy) return;
    if (age !== "adult" || !consentCurrent) {
      setConfirmationOpen(true);
      return;
    }
    if (!draft.trim()) return;
    const result = await mutate(endpoint, {
      record_id: record,
      text: draft.trim(),
      consent: true,
      notice_version: notice,
      age_confirmed_14_plus: true,
    });
    if (result) {
      setDraft((current) => (current.trim() === draft.trim() ? "" : current));
      setMessage(
        result.status === "pending"
          ? "评论已提交，等待审核；尚未公开。"
          : `评论当前状态：${commentStatuses[result.status]}。`,
      );
      setOwnPage(1);
    }
  }
  async function withdraw(item: OwnComment) {
    if (
      item.record_id !== record ||
      !window.confirm("撤回这条评论？撤回后不再公开。")
    )
      return;
    if (
      await mutate(
        `${endpoint}/${encodeURIComponent(String(item.id))}/withdraw`,
        {},
        item.revision,
      )
    )
      setMessage("评论已撤回。");
  }

  return (
    <section
      className="archive-notes archive-local-comments"
      aria-label="雁过留声"
    >
      <h4>
        <Feather size={16} aria-hidden="true" /> 雁过留声
      </h4>
      <p className="archive-local-comments__storage-note">
        公开评论经审议后展示；旧版本机评注不会自动读取、上传或删除。
      </p>
      {!eligible || proof.data === false ? (
        <p>此史事未确认全部阅读内容公开，在线评论不可用。</p>
      ) : snapshot.status === "restoring" ||
        proof.isPending ||
        list.isPending ? (
        <p role="status">正在核对评论可见范围…</p>
      ) : list.isError ? (
        <div>
          <p role="alert">评论暂时无法加载。</p>
          <Button
            variant="outline"
            type="button"
            onClick={() => void list.refetch()}
          >
            重试
          </Button>
        </div>
      ) : (
        publicList && (
          <>
            {!publicList.enabled ? (
              <p>在线评论功能尚未开放。</p>
            ) : !publicList.posting_open ? (
              <p>目前暂停接收评论，已公开评论仍可查看。</p>
            ) : !authenticated ? (
              <p>
                <Link to="/account">登录账户</Link>后才可提交评论。
              </p>
            ) : mine.isPending ? (
              <p role="status">正在核验评论提交资格…</p>
            ) : !permitted ? (
              <p>当前账户尚无已核验的评论发布资格。</p>
            ) : (
              <>
                <form
                  onSubmit={(event) => void submit(event)}
                  className="archive-parity-comment-form"
                >
                  <label>
                    评论内容
                    <Textarea
                      ref={inputRef}
                      name="comment"
                      value={draft}
                      onChange={(event) => setDraft(event.currentTarget.value)}
                      required
                      maxLength={1200}
                      rows={1}
                      placeholder="留下你的评注…"
                      aria-describedby="comment-author-help"
                      disabled={busy || age !== "adult" || !consentCurrent}
                    />
                  </label>
                  <Button
                    type="submit"
                    variant="outline"
                    className="archive-comment-submit"
                    disabled={busy || (consentCurrent && !draft.trim())}
                  >
                    {busy ? "提交中…" : "发布评论"}
                  </Button>
                </form>
                <p
                  id="comment-author-help"
                  className="archive-local-comments__storage-note"
                >
                  署名由服务端生成，不公开账户真实姓名。请勿填写他人个人信息。
                  {!consentCurrent && " 首次点击发布评论时完成必要确认。"}
                </p>
                {publicList.privacy_notice && (
                  <details className="archive-comment-notice">
                    <summary>评论信息处理说明</summary>
                    <p className="archive-local-comments__storage-note">
                      {publicList.privacy_notice}
                    </p>
                  </details>
                )}
                {confirmationOpen &&
                  createPortal(
                    <div
                      {...{
                        onCancel: (event: SyntheticEvent) =>
                          event.stopPropagation(),
                      }}
                    >
                      <Dialog
                        open
                        onOpenChange={(open) => {
                          if (!open) closeConfirmation();
                        }}
                        title="评论提交资格"
                        description="确认后即可继续填写评论。"
                      >
                        <fieldset
                          className="archive-comment-eligibility"
                          disabled={busy}
                        >
                          <legend>提交前确认</legend>
                          <label>
                            <Input
                              type="radio"
                              name="comment-age"
                              checked={age === "adult"}
                              onChange={() => setAge("adult")}
                            />{" "}
                            已满十四周岁
                          </label>
                          <label>
                            <Input
                              type="radio"
                              name="comment-age"
                              checked={age === "minor"}
                              onChange={() => {
                                setAge("minor");
                                setConsent(false);
                                setDraft("");
                              }}
                            />{" "}
                            未满十四周岁或暂不确认
                          </label>
                        </fieldset>
                        {age === "minor" && (
                          <p>
                            未获得经批准的监护同意流程前，不收集评论正文。仍可通过
                            <Link to="/rights">权利保障</Link>
                            联系依法处理相关事项。
                          </p>
                        )}
                        {publicList.privacy_notice && (
                          <p className="archive-comment-notice-text">
                            {publicList.privacy_notice}
                          </p>
                        )}
                        {age === "adult" && (
                          <label className="archive-comment-consent">
                            <Checkbox
                              checked={consent && acceptedNotice === notice}
                              disabled={
                                busy || !notice || !publicList.privacy_notice
                              }
                              onChange={(event) => {
                                setConsent(event.currentTarget.checked);
                                setAcceptedNotice(
                                  event.currentTarget.checked ? notice : "",
                                );
                              }}
                            />{" "}
                            已阅读并同意本次评论信息处理说明
                          </label>
                        )}
                        <div className="archive-comment-confirm-actions">
                          <Button
                            type="button"
                            variant="outline"
                            onClick={closeConfirmation}
                          >
                            取消
                          </Button>
                          <Button
                            type="button"
                            disabled={
                              !permitted ||
                              age !== "adult" ||
                              !consent ||
                              acceptedNotice !== notice ||
                              !notice ||
                              !publicList.privacy_notice
                            }
                            onClick={confirmEligibility}
                          >
                            继续填写
                          </Button>
                        </div>
                      </Dialog>
                    </div>,
                    document.body,
                  )}
              </>
            )}
            {error && <p role="alert">{error}</p>}
            {message && <p role="status">{message}</p>}
            {publicList.enabled && (
              <>
                <h5>公开评论</h5>
                {publicList.items.length ? (
                  <ul className="archive-comment-list">
                    {publicList.items.map((item) => (
                      <li key={item.id} className="archive-parity-result">
                        <strong>{item.author}</strong>{" "}
                        <CommentTime value={item.created_at} />
                        <p>{item.text}</p>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p>暂无公开评论。</p>
                )}
                <Pages
                  name="公开评论分页"
                  page={page}
                  total={publicList.total}
                  onPage={setPage}
                />
              </>
            )}
            {authenticated && (
              <>
                <h5>我的评论与审核状态</h5>
                {mine.isPending ? (
                  <p role="status">正在加载我的评论…</p>
                ) : mine.isError ? (
                  <div>
                    <p role="alert">我的评论暂时无法加载。</p>
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => void mine.refetch()}
                    >
                      重试
                    </Button>
                  </div>
                ) : !mine.data?.items.length ? (
                  <p>暂无我的评论。</p>
                ) : (
                  <>
                    <ul className="archive-comment-list">
                      {mine.data.items
                        .filter((item) => item.record_id === record)
                        .map((item) => (
                          <li key={item.id} className="archive-parity-result">
                            <strong>{commentStatuses[item.status]}</strong>{" "}
                            <CommentTime value={item.created_at} />
                            <p>{item.text}</p>
                            {item.reason && <p>审核意见：{item.reason}</p>}
                            {item.status !== "withdrawn" && (
                              <Button
                                type="button"
                                variant="outline"
                                disabled={busy}
                                onClick={() => void withdraw(item)}
                              >
                                撤回评论
                              </Button>
                            )}
                          </li>
                        ))}
                    </ul>
                    <Pages
                      name="我的评论分页"
                      page={ownPage}
                      total={mine.data.total}
                      onPage={setOwnPage}
                    />
                  </>
                )}
              </>
            )}
          </>
        )
      )}
    </section>
  );
}
