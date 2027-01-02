import { useEffect, useRef, useState, type FormEvent } from "react";
import { Link, useSearchParams } from "react-router";
import { z } from "zod/mini";
import { Button } from "@/components/ui/button";
import { FormField, Input, Select, Textarea } from "@/components/ui/controls";
import { PasswordInput } from "@/components/ui/password-input";
import { useSession } from "@/session/session-context";
import { AttachmentInput } from "./RightsApplication";
import {
  caseSchema,
  caseIdPattern,
  reportCategories,
  casesSchema,
  displayTime,
  encodeFiles,
  credentiallessRightsRequest,
  isReceiptToken,
  issueName,
  caseFieldLabels,
  issueTypes,
  post,
  safeError,
  statusLabel,
  validateFiles,
  type CaseDetail,
  type Receipt,
  type RightsNotice,
} from "./rights-model";

const isCaseId = (value: string) => caseIdPattern.test(value);

const downloadedAttachment = z.object({
  name: z.string(),
  mime: z.string(),
  data_base64: z.string(),
});

export function RightsTracking({
  active,
  mode = "query",
  receipt,
  notice,
  onAppeal,
  onDirtyChange,
}: {
  active: boolean;
  mode?: "query" | "account";
  receipt: Receipt | null;
  notice: RightsNotice | null;
  onAppeal: (caseId: string, token?: string, decision?: string) => void;
  onDirtyChange?: ((dirty: boolean) => void) | undefined;
}) {
  const { snapshot, request } = useSession();
  const [number, setNumber] = useState(receipt?.case_id ?? "");
  const [token, setToken] = useState(receipt?.receipt_token ?? "");
  const [details, setDetails] = useState<CaseDetail | null>(null);
  const [access, setAccess] = useState<{
    caseId: string;
    token?: string;
  } | null>(null);
  const [items, setItems] = useState<z.infer<typeof casesSchema> | null>(null);
  const [params, setParams] = useSearchParams();
  const selectedTicket = mode === "account" ? params.get("ticket") : null;
  const pageValue = Number(params.get("ticketPage") ?? "1");
  const listPage =
    Number.isSafeInteger(pageValue) && pageValue > 0 ? pageValue : 1;
  const typeValue = params.get("ticketType") ?? "";
  const typeFilter = issueTypes.some((item) => item.id === typeValue)
    ? typeValue
    : "";
  const statusValue = params.get("ticketStatus") ?? "";
  const statusFilter = [
    "pending",
    "accepted",
    "processing",
    "supplement",
    "execution",
    "feedback",
    "closed",
    "withdrawn",
    "not_accepted",
  ].includes(statusValue)
    ? statusValue
    : "";
  const [listRetry, setListRetry] = useState(0);
  const [detailRetry, setDetailRetry] = useState(0);
  function updateAccountParams(values: Record<string, string>) {
    setParams(
      (previous) => {
        const next = new URLSearchParams(previous);
        for (const [key, value] of Object.entries(values)) {
          if (!value || (key === "ticketPage" && value === "1"))
            next.delete(key);
          else next.set(key, value);
        }
        return next;
      },
      { preventScrollReset: true },
    );
  }
  const [listError, setListError] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [feedback, setFeedback] = useState("");
  const [message, setMessage] = useState("");
  const [files, setFiles] = useState<File[]>([]);
  const [withdrawConfirm, setWithdrawConfirm] = useState(false);
  const lock = useRef(false);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  useEffect(() => {
    if (receipt) {
      setNumber(receipt.case_id);
      setToken(receipt.receipt_token);
    }
  }, [receipt]);
  useEffect(() => {
    if (
      mode !== "account" ||
      !active ||
      !snapshot.identity ||
      !request ||
      selectedTicket
    )
      return;
    const controller = new AbortController();
    setListError("");
    setItems(null);
    const params = new URLSearchParams({
      page: String(listPage),
      page_size: "20",
    });
    if (typeFilter) params.set("type", typeFilter);
    if (statusFilter) params.set("status", statusFilter);
    void request(`/api/rights/mine?${params}`, casesSchema, {
      signal: controller.signal,
    })
      .then((result) => {
        if (!controller.signal.aborted) setItems(result);
      })
      .catch((failure: unknown) => {
        if (!controller.signal.aborted) setListError(safeError(failure));
      });
    return () => controller.abort();
  }, [
    mode,
    active,
    snapshot.identity,
    request,
    listPage,
    typeFilter,
    statusFilter,
    selectedTicket,
    listRetry,
  ]);
  useEffect(() => {
    if (mode !== "account") return;
    setDetails(null);
    setAccess(null);
    setMessage("");
    setFiles([]);
    setWithdrawConfirm(false);
    setFeedback("");
    setError("");
    if (!selectedTicket || !request || !snapshot.identity) return;
    if (!isCaseId(selectedTicket)) {
      setError("工单编号无效。");
      return;
    }
    const controller = new AbortController();
    void request(
      `/api/rights/cases/${encodeURIComponent(selectedTicket)}`,
      caseSchema,
      { signal: controller.signal },
    )
      .then((result) => {
        if (controller.signal.aborted) return;
        if (result.case_id !== selectedTicket) throw new Error("case mismatch");
        setDetails(result);
        setAccess({ caseId: selectedTicket });
      })
      .catch((failure: unknown) => {
        if (!controller.signal.aborted) setError(safeError(failure));
      });
    return () => controller.abort();
  }, [mode, selectedTicket, request, snapshot.identity, detailRetry]);

  useEffect(() => {
    if (mode === "account")
      onDirtyChange?.(message.trim().length > 0 || files.length > 0);
  }, [mode, message, files, onDirtyChange]);
  useEffect(
    () => () => {
      if (mode === "account") onDirtyChange?.(false);
    },
    [mode, onDirtyChange],
  );

  function run(action: () => Promise<void>) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError("");
    setFeedback("");
    void action()
      .catch((failure: unknown) => {
        if (mounted.current) setError(safeError(failure));
      })
      .finally(() => {
        lock.current = false;
        if (mounted.current) setBusy(false);
      });
  }
  function selectCase(caseId: string, receiptToken?: string) {
    if (!isCaseId(caseId)) {
      setError("请输入正确的事项编号。");
      return;
    }
    setDetails(null);
    setAccess(null);
    setMessage("");
    setFiles([]);
    setWithdrawConfirm(false);
    run(async () => {
      const path = `/api/rights/cases/${encodeURIComponent(caseId)}`;
      const result = receiptToken
        ? await credentiallessRightsRequest(
            `${path}/track`,
            caseSchema,
            post({ receipt_token: receiptToken }),
          )
        : await request!(path, caseSchema);
      if (result.case_id !== caseId) throw new Error("case mismatch");
      if (mounted.current) {
        setDetails(result);
        setAccess({ caseId, ...(receiptToken ? { token: receiptToken } : {}) });
      }
    });
  }
  function track(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (
      !isCaseId(number.trim()) ||
      (token.trim()
        ? !isReceiptToken(token.trim())
        : !snapshot.identity || !request)
    ) {
      setError("请输入正确工单编号及安全查询凭证，或登录本人账户后核验。");
      return;
    }
    selectCase(number.trim(), token.trim() || undefined);
  }
  function postCase(endpoint: string, schema: typeof caseSchema, body: object) {
    if (!access) throw new Error("missing access");
    const client = access.token ? credentiallessRightsRequest : request;
    if (!client) throw new Error("missing session");
    return client(
      `/api/rights/cases/${encodeURIComponent(access.caseId)}/${endpoint}`,
      schema,
      post({
        ...body,
        ...(access.token ? { receipt_token: access.token } : {}),
      }),
    );
  }
  const closed =
    !details ||
    ["closed", "withdrawn", "not_accepted"].includes(details.status);

  return (
    <div className="rights-tracking">
      {mode === "account" && !selectedTicket && (
        <section
          className="rights-section"
          aria-labelledby="rights-mine-heading"
        >
          <p className="rights-kicker">MY CASES</p>
          <h2 id="rights-mine-heading">办理记录</h2>
          {snapshot.identity ? (
            <>
              <div className="rights-query-filters">
                <FormField label="事项类型筛选">
                  <Select
                    value={typeFilter}
                    onChange={(e) => {
                      updateAccountParams({
                        ticketPage: "1",
                        ticketType: e.currentTarget.value,
                      });
                    }}
                  >
                    <option value="">全部事项</option>
                    {issueTypes.map((item) => (
                      <option key={item.id} value={item.id}>
                        {item.name}
                      </option>
                    ))}
                  </Select>
                </FormField>
                <FormField label="办理状态筛选">
                  <Select
                    value={statusFilter}
                    onChange={(e) => {
                      updateAccountParams({
                        ticketPage: "1",
                        ticketStatus: e.currentTarget.value,
                      });
                    }}
                  >
                    <option value="">全部状态</option>
                    {[
                      "pending",
                      "accepted",
                      "processing",
                      "supplement",
                      "execution",
                      "feedback",
                      "closed",
                      "withdrawn",
                      "not_accepted",
                    ].map((value) => (
                      <option key={value} value={value}>
                        {statusLabel(value)}
                      </option>
                    ))}
                  </Select>
                </FormField>
              </div>
              {listError && (
                <div role="alert" className="rights-error">
                  <p>{listError}</p>
                  <Button
                    variant="outline"
                    onClick={() => setListRetry((value) => value + 1)}
                  >
                    重试
                  </Button>
                </div>
              )}
              {items?.items.length === 0 && <p>当前账户暂无办理事项。</p>}
              {items && items.items.length > 0 && (
                <ul className="rights-case-list">
                  {items.items.map((item) => (
                    <li key={item.case_id}>
                      <div>
                        <strong>{issueName(item.type, item.form_kind)}</strong>
                        <p>
                          {item.case_id} · {displayTime(item.created_at)} ·{" "}
                          {statusLabel(item.display_status || item.status)}
                        </p>
                        {item.updated_at && (
                          <p>最近更新：{displayTime(item.updated_at)}</p>
                        )}
                      </div>
                      <Button
                        variant="outline"
                        disabled={busy}
                        onClick={() =>
                          updateAccountParams({ ticket: item.case_id })
                        }
                      >
                        查看详情
                      </Button>
                    </li>
                  ))}
                </ul>
              )}
              {items && items.total > items.page_size && (
                <nav className="rights-actions" aria-label="事项分页">
                  <Button
                    variant="outline"
                    disabled={listPage <= 1}
                    onClick={() =>
                      updateAccountParams({ ticketPage: String(listPage - 1) })
                    }
                  >
                    上一页
                  </Button>
                  <span>第 {listPage} 页</span>
                  <Button
                    variant="outline"
                    disabled={listPage * items.page_size >= items.total}
                    onClick={() =>
                      updateAccountParams({ ticketPage: String(listPage + 1) })
                    }
                  >
                    下一页
                  </Button>
                </nav>
              )}
              {!items && !listError && (
                <p role="status">正在读取账户工单记录。</p>
              )}
            </>
          ) : (
            <p>
              无需注册即可凭安全查询凭证办理及查询。已使用站内账户提交的事项也可在{" "}
              <Link className="text-link" to="/login">
                登录
              </Link>{" "}
              后查看。
            </p>
          )}
        </section>
      )}
      {mode === "query" && (
        <form className="rights-form" onSubmit={track}>
          <h2>工单身份核验</h2>
          <FormField label="工单编号">
            <Input
              required
              value={number}
              maxLength={128}
              onChange={(event) => setNumber(event.target.value)}
              autoComplete="off"
            />
          </FormField>
          <FormField
            label="安全查询凭证"
            hint={
              snapshot.identity
                ? "本人账户查询时可留空；他人编号不能作为授权依据。"
                : "提交工单时领取的64位凭证。"
            }
          >
            <PasswordInput
              required={!snapshot.identity}
              value={token}
              maxLength={64}
              onChange={(event) => setToken(event.target.value)}
              autoComplete="off"
            />
          </FormField>
          <Button
            className="rights-primary"
            type="submit"
            disabled={busy || notice?.tracking_enabled === false}
          >
            {busy ? "处理中…" : "查询办理进度"}
          </Button>
        </form>
      )}
      {selectedTicket && !details && !error && (
        <p role="status">正在读取工单详情。</p>
      )}
      {error && (
        <div role="alert" className="rights-error">
          <p>{error}</p>
          {selectedTicket && !details && (
            <Button
              variant="outline"
              onClick={() => setDetailRetry((value) => value + 1)}
            >
              重试
            </Button>
          )}
        </div>
      )}
      {feedback && <p role="status">{feedback}</p>}
      {details &&
        access &&
        (mode !== "account" || details.case_id === selectedTicket) && (
          <section
            className="rights-form"
            aria-labelledby="rights-case-detail-heading"
          >
            <h2 id="rights-case-detail-heading">
              {mode === "account" ? "办理进度详情" : "工单详情"}
            </h2>
            {!["record_report", "staff_report"].includes(details.type) && (
              <p className="rights-muted">
                依据编纂宪章第十七条，权利保障申请应于五个工作日内予以受理；受理并非办结。
              </p>
            )}
            <dl className="rights-case-detail">
              <div>
                <dt>工单编号</dt>
                <dd>{details.case_id}</dd>
              </div>
              <div>
                <dt>事项类型</dt>
                <dd>{issueName(details.type, details.form_kind)}</dd>
              </div>
              <div>
                <dt>提交时间</dt>
                <dd>{displayTime(details.created_at)}</dd>
              </div>
              <div>
                <dt>办理状态</dt>
                <dd>{statusLabel(details.display_status || details.status)}</dd>
              </div>
              {details.timeline.length > 0 && (
                <div>
                  <dt>最新处理进展</dt>
                  <dd>
                    {details.timeline.at(-1)?.message ||
                      statusLabel(details.timeline.at(-1)!.status)}{" "}
                    · {displayTime(details.timeline.at(-1)!.created_at)}
                  </dd>
                </div>
              )}
              {details.record_id != null && (
                <div>
                  <dt>关联史事</dt>
                  <dd>编号 {details.record_id}</dd>
                </div>
              )}
              {details.feedback && (
                <div>
                  <dt>办理反馈</dt>
                  <dd>{details.feedback}</dd>
                </div>
              )}
              {details.related_matter && (
                <div>
                  <dt>相关事项</dt>
                  <dd>{details.related_matter}</dd>
                </div>
              )}
              {details.description && (
                <div>
                  <dt>提交内容</dt>
                  <dd>{details.description}</dd>
                </div>
              )}
              {details.requested_action && (
                <div>
                  <dt>处理诉求</dt>
                  <dd>{details.requested_action}</dd>
                </div>
              )}
              {caseFieldLabels(details.type, details.form_kind).map(
                ([key, label]) => {
                  const value =
                    details.fields?.[
                      key as keyof NonNullable<typeof details.fields>
                    ];
                  return value ? (
                    <div key={key}>
                      <dt>{label}</dt>
                      <dd>
                        {key === "report_category"
                          ? (reportCategories.find(
                              ([id]) => id === value,
                            )?.[1] ?? value)
                          : value}
                      </dd>
                    </div>
                  ) : null;
                },
              )}
            </dl>
            <h3>办理时间线</h3>
            <ol className="rights-timeline">
              {details.timeline.map((item, index) => (
                <li key={`${item.created_at}-${index}`}>
                  <strong>{statusLabel(item.status)}</strong>
                  <time>{displayTime(item.created_at)}</time>
                  {item.message && <p>{item.message}</p>}
                </li>
              ))}
            </ol>
            {details.attachments.length > 0 && (
              <>
                <h3>本人事项材料</h3>
                <ul className="rights-file-list">
                  {details.attachments.map((file) => (
                    <li key={file.id}>
                      <span>{file.name}</span>
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={busy}
                        onClick={() =>
                          run(async () => {
                            const client = access.token
                              ? credentiallessRightsRequest
                              : request;
                            if (!client) throw new Error("missing session");
                            const data = await client(
                              `/api/rights/cases/${encodeURIComponent(access.caseId)}/attachments/${encodeURIComponent(file.id)}`,
                              downloadedAttachment,
                              post({
                                format: "json",
                                ...(access.token
                                  ? { receipt_token: access.token }
                                  : {}),
                              }),
                            );
                            if (!mounted.current || data.mime !== file.mime)
                              return;
                            const bytes = Uint8Array.from(
                              atob(data.data_base64),
                              (character) => character.charCodeAt(0),
                            );
                            if (bytes.length !== file.size)
                              throw new Error("attachment size mismatch");
                            const url = URL.createObjectURL(
                              new Blob([bytes], { type: data.mime }),
                            );
                            const anchor = document.createElement("a");
                            anchor.href = url;
                            anchor.download = data.name.replace(/[\\/]/g, "_");
                            anchor.click();
                            setTimeout(() => URL.revokeObjectURL(url), 1000);
                          })
                        }
                      >
                        下载
                      </Button>
                    </li>
                  ))}
                </ul>
              </>
            )}
            {!closed && notice && details.supplements_allowed === true && (
              <div className="rights-fields">
                <h3>补充材料</h3>
                <FormField label="补充说明（选填）">
                  <Textarea
                    value={message}
                    disabled={busy}
                    maxLength={4000}
                    onChange={(event) => setMessage(event.target.value)}
                  />
                </FormField>
                <AttachmentInput
                  files={files}
                  onChange={setFiles}
                  notice={notice}
                  disabled={busy}
                />
                <Button
                  variant="outline"
                  disabled={busy || (!message.trim() && files.length === 0)}
                  onClick={() => {
                    const problem = validateFiles(files, notice.attachments);
                    if (problem) {
                      setError(problem);
                      return;
                    }
                    run(async () => {
                      const result = await postCase("supplements", caseSchema, {
                        message: message.trim(),
                        attachments: await encodeFiles(files),
                      });
                      if (mounted.current) {
                        setDetails(result);
                        setMessage("");
                        setFiles([]);
                        setFeedback("补充材料已登记。");
                      }
                    });
                  }}
                >
                  提交补充材料
                </Button>
              </div>
            )}
            {!closed && details.supplements_allowed !== true && (
              <p className="rights-inline-note" role="status">
                {details.guardian_reverification_required
                  ? "原监护同意已失效或用途、告知发生变化，新增补充材料需重新核验。目前仍可查询及撤回事项。"
                  : "当前事项未获补充材料授权，暂不接收新增资料。"}
              </p>
            )}
            {!closed && (
              <div className="rights-fields">
                {!withdrawConfirm ? (
                  <Button
                    variant="outline"
                    disabled={busy}
                    onClick={() => setWithdrawConfirm(true)}
                  >
                    撤回事项
                  </Button>
                ) : (
                  <div
                    className="rights-withdraw"
                    role="group"
                    aria-label="确认撤回"
                  >
                    <p>确认撤回此事项？</p>
                    <Button
                      variant="outline"
                      onClick={() => setWithdrawConfirm(false)}
                    >
                      取消
                    </Button>
                    <Button
                      variant="destructive"
                      disabled={busy}
                      onClick={() =>
                        run(async () => {
                          const result = await postCase(
                            "withdraw",
                            caseSchema,
                            {},
                          );
                          if (mounted.current) {
                            setDetails(result);
                            setWithdrawConfirm(false);
                            setFeedback("事项已撤回。");
                          }
                        })
                      }
                    >
                      确认撤回
                    </Button>
                  </div>
                )}
              </div>
            )}
            <Button
              variant="outline"
              onClick={() =>
                onAppeal(
                  details.case_id,
                  access.token,
                  details.feedback ?? undefined,
                )
              }
            >
              提出申诉
            </Button>
          </section>
        )}
    </div>
  );
}
