import { useEffect, useRef, useState, type FormEvent } from "react";
import { Link } from "react-router";
import { z } from "zod/mini";
import { Button } from "@/components/ui/button";
import { FormField, Input, Textarea } from "@/components/ui/controls";
import { PasswordInput } from "@/components/ui/password-input";
import { useSession } from "@/session/session-context";
import { AttachmentInput } from "./RightsApplication";
import {
  caseSchema,
  casesSchema,
  displayTime,
  encodeFiles,
  guestRequest,
  isReceiptToken,
  issueName,
  issueTypes,
  post,
  safeError,
  statusLabel,
  validateFiles,
  type CaseDetail,
  type Receipt,
  type RightsNotice,
} from "./rights-model";

const isCaseId = (value: string) => /^QR-[a-f0-9]{32}$/.test(value);

const downloadedAttachment = z.object({
  name: z.string(),
  mime: z.string(),
  data_base64: z.string(),
});

export function RightsTracking({
  active,
  receipt,
  notice,
  onAppeal,
}: {
  active: boolean;
  receipt: Receipt | null;
  notice: RightsNotice | null;
  onAppeal: (caseId: string) => void;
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
  const [listPage, setListPage] = useState(1);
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
    if (!active || !snapshot.identity || !request) return;
    const controller = new AbortController();
    setListError("");
    void request(
      `/api/rights/mine?page=${listPage}&page_size=20`,
      casesSchema,
      { signal: controller.signal },
    )
      .then((result) => {
        if (!controller.signal.aborted) setItems(result);
      })
      .catch((failure: unknown) => {
        if (!controller.signal.aborted) setListError(safeError(failure));
      });
    return () => controller.abort();
  }, [active, snapshot.identity, request, listPage]);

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
        ? await guestRequest(
            `${path}/track`,
            caseSchema,
            post({ receipt_token: receiptToken }),
          )
        : await request!(path, caseSchema);
      if (mounted.current) {
        setDetails(result);
        setAccess({ caseId, ...(receiptToken ? { token: receiptToken } : {}) });
      }
    });
  }
  function track(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!isCaseId(number.trim()) || !isReceiptToken(token.trim())) {
      setError("请输入完整事项编号与64位安全查询凭证。");
      return;
    }
    selectCase(number.trim(), token.trim());
  }
  function postCase(endpoint: string, schema: typeof caseSchema, body: object) {
    if (!access) throw new Error("missing access");
    const client = access.token ? guestRequest : request;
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
  const closed = !details || ["closed", "withdrawn"].includes(details.status);

  return (
    <div className="rights-tracking">
      <section className="rights-section" aria-labelledby="rights-mine-heading">
        <p className="rights-kicker">MY CASES</p>
        <h2 id="rights-mine-heading">我的申请</h2>
        {snapshot.identity ? (
          <>
            {listError && (
              <p role="alert" className="rights-error">
                {listError}
              </p>
            )}
            {items?.items.length === 0 && <p>当前账户暂无办理事项。</p>}
            {items && items.items.length > 0 && (
              <ul className="rights-case-list">
                {items.items.map((item) => (
                  <li key={item.case_id}>
                    <div>
                      <strong>{issueName(item.type)}</strong>
                      <p>
                        {item.case_id} · {displayTime(item.created_at)} ·{" "}
                        {statusLabel(item.status)}
                      </p>
                    </div>
                    <Button
                      variant="outline"
                      disabled={busy}
                      onClick={() => selectCase(item.case_id)}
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
                  onClick={() => setListPage((value) => value - 1)}
                >
                  上一页
                </Button>
                <span>第 {listPage} 页</span>
                <Button
                  variant="outline"
                  disabled={listPage * items.page_size >= items.total}
                  onClick={() => setListPage((value) => value + 1)}
                >
                  下一页
                </Button>
              </nav>
            )}
            {!items && !listError && (
              <p role="status">正在读取账户申请记录。</p>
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
      <form className="rights-form" onSubmit={track}>
        <h2>凭证查询</h2>
        <FormField label="事项编号">
          <Input
            required
            value={number}
            maxLength={128}
            onChange={(event) => setNumber(event.target.value)}
            autoComplete="off"
          />
        </FormField>
        <FormField label="安全查询凭证">
          <PasswordInput
            required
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
      {error && (
        <p role="alert" className="rights-error">
          {error}
        </p>
      )}
      {feedback && <p role="status">{feedback}</p>}
      {details && access && (
        <section
          className="rights-form"
          aria-labelledby="rights-case-detail-heading"
        >
          <h2 id="rights-case-detail-heading">事项详情</h2>
          <dl className="rights-case-detail">
            <div>
              <dt>事项编号</dt>
              <dd>{details.case_id}</dd>
            </div>
            <div>
              <dt>事项类型</dt>
              <dd>{issueName(details.type)}</dd>
            </div>
            <div>
              <dt>提交时间</dt>
              <dd>{displayTime(details.created_at)}</dd>
            </div>
            <div>
              <dt>办理状态</dt>
              <dd>{statusLabel(details.status)}</dd>
            </div>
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
            {issueTypes
              .find((item) => item.id === details.type)
              ?.fields.map(([key, label]) => {
                const value = details.fields?.[key];
                return value ? (
                  <div key={key}>
                    <dt>{label}</dt>
                    <dd>{value}</dd>
                  </div>
                ) : null;
              })}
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
                          const client = access.token ? guestRequest : request;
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
          <Button variant="outline" onClick={() => onAppeal(details.case_id)}>
            提出申诉
          </Button>
        </section>
      )}
    </div>
  );
}
