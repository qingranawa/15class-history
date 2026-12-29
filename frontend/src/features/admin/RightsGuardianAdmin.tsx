import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type FormEvent,
  type RefObject,
} from "react";
import { useQuery } from "@tanstack/react-query";
import { z } from "zod/mini";
import { ApiError } from "@/api/client";
import { Button } from "@/components/ui/button";
import { Checkbox, FormField, Input, Select } from "@/components/ui/controls";
import { LoadingState } from "@/components/ui/states";
import { useEditor } from "@/features/editorial/lifecycle";
import { labels } from "./rights-admin-data";
import "./rights-guardian-admin.css";

const route = "/api/rights/admin/guardian-consents";
const states = {
  awaiting_independent_review: "待独立核验",
  awaiting_guardian_confirmation: "待监护本人确认",
  confirmed: "已确认（待使用）",
  consumed: "已用于事项",
  revoked: "已撤销",
  expired: "已过期",
} as const;
const caseType = z.enum(
  Object.keys(labels) as [keyof typeof labels, ...(keyof typeof labels)[]],
);
const token = z.string().check(z.regex(/^[a-f0-9]{64}$/));
const consentId = z.string().check(z.regex(/^GC-[a-f0-9]{32}$/));
const stateSchema = z.enum(
  Object.keys(states) as [keyof typeof states, ...(keyof typeof states)[]],
);
const unixTime = z.int().check(z.positive());
const accountId = z.int().check(z.positive());
const row = z.object({
  consent_id: consentId,
  type: caseType,
  notice_version: z.string(),
  issuer_id: z.nullable(accountId),
  approved_by: z.nullable(accountId),
  expires_at: unixTime,
  status: stateSchema,
});
const detailSchema = z.extend(row, {
  verification_reference: z.string(),
  approval_reference: z.string(),
});
const listSchema = z.object({
  items: z.array(row),
  total: z.int().check(z.nonnegative()),
  page: z.int().check(z.positive()),
  page_size: z.int().check(z.positive()),
});
const policySchema = z.object({
  open: z.boolean(),
  guardian_consent_enabled: z.boolean(),
  notice_version: z.string(),
});
const issueSchema = z.object({
  consent_id: consentId,
  status: stateSchema,
  expires_at: unixTime,
});
const confirmationSchema = z.object({
  consent_id: consentId,
  guardian_confirmation_token: token,
  expires_at: unixTime,
});
const revokeSchema = z.object({
  consent_id: consentId,
  revoked: z.literal(true),
});
type Row = z.infer<typeof row>;
type Detail = z.infer<typeof detailSchema>;
type Policy = z.infer<typeof policySchema>;

const validReference = (value: string) =>
  /^[A-Za-z0-9][A-Za-z0-9._-]{2,99}$/.test(value.trim());
const validCommitment = (value: string) =>
  /^[a-f0-9]{64}$/.test(value.trim()) && !/^([a-f0-9])\1+$/.test(value.trim());
const formatTime = (value: number) =>
  new Date(value * 1000).toLocaleString("zh-CN");
const unavailable = (error: unknown) =>
  error instanceof ApiError && [401, 403, 404, 503].includes(error.status);

function workflowError(error: unknown, action: string) {
  if (unavailable(error)) return "授权或配置不可用，结果待核。";
  if (error instanceof ApiError && error.status === 409)
    return "状态或授权已变，请刷新。";
  return `${action}结果待核，请刷新，勿假定已完成。`;
}

/** The metadata list is memory-scoped and queried through the existing
 * authenticated editor transport. The one-time secret never enters a query
 * cache, local/session storage, an URL, a log, or an automated clipboard. */
export function RightsGuardianAdmin({
  onPanelChange,
}: {
  onPanelChange?: (open: boolean) => void;
}) {
  const { identity, epoch, read } = useEditor();
  const [page, setPage] = useState(1);
  const [panelOpen, setPanelOpen] = useState(false);
  const approved = useQuery({
    queryKey: ["rights-guardian-admin", identity.id, epoch, page],
    queryFn: async ({ signal }) => {
      const [data, policy] = await Promise.all([
        read(`${route}?page=${page}&page_size=10`, listSchema, { signal }),
        read("/api/rights", policySchema, { signal }),
      ]);
      return { data, policy };
    },
    gcTime: 0,
    staleTime: 0,
    retry: false,
    refetchOnWindowFocus: true,
    networkMode: "always",
  });
  useEffect(() => {
    onPanelChange?.(panelOpen && approved.isSuccess && !approved.isError);
  }, [panelOpen, approved.isSuccess, approved.isError, onPanelChange]);
  if (!approved.isSuccess || approved.isError) return null;
  const { data, policy } = approved.data;
  return (
    <GuardianPanel
      key={`${identity.id}:${epoch}`}
      data={data}
      policy={policy}
      checking={approved.isFetching}
      reload={() => approved.refetch()}
      setPage={setPage}
      panelOpen={panelOpen}
      setPanelOpen={setPanelOpen}
    />
  );
}

function GuardianPanel({
  data,
  policy,
  checking,
  reload,
  setPage,
  panelOpen,
  setPanelOpen,
}: {
  data: z.infer<typeof listSchema>;
  policy: Policy;
  checking: boolean;
  reload: () => Promise<unknown>;
  setPage: (page: number) => void;
  panelOpen: boolean;
  setPanelOpen: (value: boolean) => void;
}) {
  const { identity, confirmFormDiscard } = useEditor();
  const issueForm = useRef<HTMLFormElement>(null);
  const [selected, setSelected] = useState<Row | null>(null);
  const trigger = useRef<HTMLButtonElement | null>(null);
  const scrollTop = useRef(0);
  function openDetail(item: Row, button: HTMLButtonElement) {
    trigger.current = button;
    scrollTop.current = button.closest("main")?.scrollTop ?? 0;
    setSelected(item);
  }
  function closeDetail() {
    setSelected(null);
    requestAnimationFrame(() => {
      const main = document.getElementById("admin-main-content");
      main?.scrollTo({ top: scrollTop.current });
      if (trigger.current?.isConnected)
        trigger.current.focus({ preventScroll: true });
      else main?.focus({ preventScroll: true });
    });
  }
  const [notice, setNotice] = useState("");
  const issueApproved = policy.open && policy.guardian_consent_enabled;
  const canIssue = !checking && issueApproved;
  const pageCount = Math.max(1, Math.ceil(data.total / data.page_size));
  useEffect(() => {
    if (data.page > pageCount) setPage(pageCount);
  }, [data.page, pageCount, setPage]);
  return (
    <section
      className="rights-guardian"
      aria-labelledby="rights-guardian-title"
    >
      <header className="rights-guardian__heading">
        <div>
          <p className="rights-guardian__eyebrow">独立核验 · 仅获准人员</p>
          <h2 id="rights-guardian-title">未满十四周岁监护同意核验</h2>
          <p>
            真实核验身份、关系及事项同意，登记中性索引；另一获准人员独立复核、监护本人确认后方可生成申请票。
          </p>
        </div>
        <Button
          type="button"
          variant="outline"
          aria-expanded={panelOpen}
          disabled={!!selected}
          onClick={() => {
            if (
              panelOpen &&
              issueForm.current &&
              !confirmFormDiscard(issueForm.current)
            )
              return;
            setPanelOpen(!panelOpen);
          }}
        >
          {panelOpen ? "收起核验工作台" : "展开核验工作台"}
        </Button>
      </header>
      {panelOpen && (
        <>
          <div
            className="rights-guardian__browse"
            style={selected ? { display: "none" } : undefined}
          >
            <p className="rights-guardian__warning">
              本站不收未成年人或监护人姓名、证件、电话、证据正文或影像。索引须指向批准独立保管的材料。核验未完成，停止签发并告知已核实的替代渠道。
            </p>
            <p>
              当前告知版本：<strong>{policy.notice_version}</strong> ·{" "}
              {canIssue ? "入口已获准开放" : "暂不签发新的核验凭证"}
            </p>
            {!canIssue && (
              <p className="rights-guardian__muted">
                获准人员仍可查看登记、核实撤销；暂停签发不影响已有权利。
              </p>
            )}
            {issueApproved && (
              <IssueForm
                formRef={issueForm}
                noticeVersion={policy.notice_version}
                checking={checking}
                onRegistered={async (id) => {
                  setNotice(`已登记 ${id}，待另一名人员独立核验；无确认票。`);
                  await reload();
                }}
              />
            )}
            {notice && <p role="status">{notice}</p>}
            <div className="rights-guardian__subheading">
              <h3>核验登记</h3>
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={checking}
                onClick={() => void reload()}
              >
                刷新核验登记
              </Button>
            </div>
            <div
              className="access-workspace__scroll"
              tabIndex={0}
              role="region"
              aria-label="监护同意核验登记"
            >
              <table>
                <thead>
                  <tr>
                    {[
                      "登记编号",
                      "事项用途",
                      "核验状态",
                      "登记人员",
                      "现阶段有效期",
                      "操作",
                    ].map((label) => (
                      <th key={label} scope="col">
                        {label}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {data.items.map((item) => (
                    <tr key={item.consent_id}>
                      <td className="rights-id">{item.consent_id}</td>
                      <td>{labels[item.type]}</td>
                      <td>{states[item.status]}</td>
                      <td>
                        {item.issuer_id === identity.id
                          ? "本人"
                          : item.issuer_id
                            ? `账号 #${item.issuer_id}`
                            : "未登记"}
                      </td>
                      <td>{formatTime(item.expires_at)}</td>
                      <td>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          aria-label={`核验详情 ${item.consent_id}`}
                          disabled={checking}
                          onClick={(event) => {
                            setNotice("");
                            openDetail(item, event.currentTarget);
                          }}
                        >
                          详情
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {!data.items.length && (
                <p className="access-workspace__empty">暂无实际核验登记。</p>
              )}
            </div>
            <div className="rights-pagination">
              <p>
                共 {data.total} 项 · 第 {data.page} / {pageCount} 页
              </p>
              <div className="rights-actions">
                <Button
                  type="button"
                  variant="outline"
                  disabled={checking || data.page <= 1}
                  onClick={() => {
                    setSelected(null);
                    setPage(data.page - 1);
                  }}
                >
                  上一页
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  disabled={checking || data.page >= pageCount}
                  onClick={() => {
                    setSelected(null);
                    setPage(data.page + 1);
                  }}
                >
                  下一页
                </Button>
              </div>
            </div>
          </div>
          {selected && (
            <GuardianDetails
              key={selected.consent_id}
              selected={selected}
              canApprove={issueApproved}
              onClose={closeDetail}
              onChanged={() => void reload()}
            />
          )}
        </>
      )}
    </section>
  );
}

function Attestation({
  checked,
  change,
  children,
}: {
  checked: boolean;
  change: (value: boolean) => void;
  children: string;
}) {
  return (
    <label className="rights-guardian__check">
      <Checkbox
        checked={checked}
        onChange={(event) => change(event.currentTarget.checked)}
      />{" "}
      {children}
    </label>
  );
}

function ReferenceField({
  label,
  hint,
  value,
  change,
}: {
  label: string;
  hint?: string;
  value: string;
  change: (value: string) => void;
}) {
  return (
    <FormField label={label} hint={hint ?? ""}>
      <Input
        aria-label={label}
        value={value}
        maxLength={100}
        autoComplete="off"
        spellCheck={false}
        onChange={(event) => change(event.currentTarget.value)}
      />
    </FormField>
  );
}

function IssueForm({
  formRef,
  noticeVersion,
  checking,
  onRegistered,
}: {
  formRef: RefObject<HTMLFormElement | null>;
  noticeVersion: string;
  checking: boolean;
  onRegistered: (id: string) => Promise<void>;
}) {
  const {
    read,
    runPending,
    markDirty,
    markManualDirty,
    beginFormSave,
    commitFormSave,
  } = useEditor();
  const [type, setType] = useState<keyof typeof labels | "">("");
  const [commitment, setCommitment] = useState("");
  const [reference, setReference] = useState("");
  const [relationship, setRelationship] = useState(false);
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const operation = useRef(crypto.randomUUID());
  const pending = useRef(false);
  const alive = useRef(true);
  const controller = useRef<AbortController | null>(null);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      controller.current?.abort();
    };
  }, []);
  function edited() {
    markDirty();
    operation.current = crypto.randomUUID();
    setNotice("");
  }
  async function issue(event: FormEvent) {
    event.preventDefault();
    if (pending.current || checking) return;
    if (
      !type ||
      !validCommitment(commitment) ||
      !validReference(reference) ||
      !relationship ||
      !consent
    ) {
      setNotice("请完成核验，填写用途、承诺码及中性索引。");
      return;
    }
    markManualDirty();
    const submitted = beginFormSave(event.currentTarget as HTMLFormElement);
    pending.current = true;
    setBusy(true);
    setNotice("");
    const abort = new AbortController();
    controller.current = abort;
    try {
      const registered = await runPending(async () => {
        const response = await read(route, issueSchema, {
          method: "POST",
          signal: abort.signal,
          headers: { "Idempotency-Key": operation.current },
          body: JSON.stringify({
            type,
            notice_version: noticeVersion,
            receipt_commitment: commitment.trim(),
            guardian_relationship_verified: relationship,
            guardian_consent_verified: consent,
            verification_reference: reference.trim(),
          }),
        });
        if (response.status !== "awaiting_independent_review") {
          setNotice(
            `${response.consent_id} 为「${states[response.status]}」，请刷新核对；无新票。`,
          );
          return false;
        }
        const actual = await read(
          `${route}/${encodeURIComponent(response.consent_id)}`,
          detailSchema,
          { signal: abort.signal },
        );
        if (
          actual.consent_id !== response.consent_id ||
          actual.type !== type ||
          actual.notice_version !== noticeVersion ||
          actual.status !== "awaiting_independent_review"
        )
          throw new Error("登记结果待核对");
        if (!alive.current || abort.signal.aborted) return false;
        await onRegistered(response.consent_id);
        return commitFormSave(submitted);
      });
      if (!registered || !alive.current || abort.signal.aborted) return;
      setType("");
      setCommitment("");
      setReference("");
      setRelationship(false);
      setConsent(false);
      operation.current = crypto.randomUUID();
    } catch (error) {
      if (alive.current && !abort.signal.aborted)
        setNotice(workflowError(error, "登记"));
    } finally {
      pending.current = false;
      if (alive.current) setBusy(false);
    }
  }
  return (
    <form
      ref={formRef}
      className="rights-guardian__form"
      aria-label="登记监护同意核验"
      onSubmit={issue}
      autoComplete="off"
    >
      <h3>第一步 · 登记真实核验依据</h3>
      <fieldset disabled={busy || checking}>
        <FormField label="核验事项用途">
          <Select
            aria-label="核验事项用途"
            value={type}
            onChange={(event) => {
              edited();
              setType(event.currentTarget.value as typeof type);
            }}
          >
            <option value="">请选择事项</option>
            {Object.entries(labels).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </Select>
        </FormField>
        <FormField
          label="申请人提供的查询凭证承诺码"
          hint="仅SHA-256（64位小写十六进制），勿索取原始凭证。"
        >
          <Input
            aria-label="查询凭证承诺码"
            value={commitment}
            maxLength={64}
            autoComplete="off"
            spellCheck={false}
            onChange={(event) => {
              edited();
              setCommitment(event.currentTarget.value);
            }}
          />
        </FormField>
        <ReferenceField
          label="初次核验中性证据索引"
          hint="只填独立保管中性编号（字母、数字、点、短横线、下划线），勿填身份、联系方式、正文或链接。"
          value={reference}
          change={(value) => {
            edited();
            setReference(value);
          }}
        />
        <Attestation
          checked={relationship}
          change={(value) => {
            edited();
            setRelationship(value);
          }}
        >
          已经通过依法批准的渠道真实核实监护身份与关系。
        </Attestation>
        <Attestation
          checked={consent}
          change={(value) => {
            edited();
            setConsent(value);
          }}
        >
          已真实核实监护人同意本事项、当前告知和必要补充；仍需独立复核、本人确认。
        </Attestation>
        <Button
          type="submit"
          disabled={
            busy ||
            !type ||
            !validCommitment(commitment) ||
            !validReference(reference) ||
            !relationship ||
            !consent
          }
        >
          {busy ? "正在登记…" : "登记核验依据"}
        </Button>
      </fieldset>
      {notice && <p role="alert">{notice}</p>}
    </form>
  );
}

function GuardianDetails({
  selected,
  canApprove,
  onClose,
  onChanged,
}: {
  selected: Row;
  canApprove: boolean;
  onClose: () => void;
  onChanged: () => void;
}) {
  const { identity, read, confirmFormDiscard } = useEditor();
  const approveEditor = useEditor();
  const revokeEditor = useEditor();
  const approveForm = useRef<HTMLFormElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  useLayoutEffect(() => {
    heading.current?.closest("main")?.scrollTo({ top: 0 });
    heading.current?.focus({ preventScroll: true });
  }, [selected.consent_id]);
  const revokeForm = useRef<HTMLFormElement>(null);
  const [detail, setDetail] = useState<Detail | null>(null);
  const [message, setMessage] = useState("");
  const [reference, setReference] = useState("");
  const [independent, setIndependent] = useState(false);
  const [revokeReference, setRevokeReference] = useState("");
  const [revokeConfirmed, setRevokeConfirmed] = useState(false);
  const [issued, setIssued] = useState<z.infer<
    typeof confirmationSchema
  > | null>(null);
  const [busy, setBusy] = useState(false);
  const [blocked, setBlocked] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const uncertainApprove = useRef(false);
  const uncertainRevoke = useRef(false);
  // These independent, memory-only flags survive a detail reread hiding one
  // form, without retaining an actual confirmation ticket or draft contents.
  useEffect(() => {
    if (reference || independent) approveEditor.markManualDirty();
    else if (!uncertainApprove.current) approveEditor.clearManualDirty();
  }, [reference, independent, approveEditor]);
  useEffect(() => {
    if (revokeReference || revokeConfirmed) revokeEditor.markManualDirty();
    else if (!uncertainRevoke.current) revokeEditor.clearManualDirty();
  }, [revokeReference, revokeConfirmed, revokeEditor]);
  const pending = useRef(false);
  const alive = useRef(true);
  const requestAbort = useRef<AbortController | null>(null);
  useEffect(() => {
    alive.current = true;
    const controller = new AbortController();
    void read(
      `${route}/${encodeURIComponent(selected.consent_id)}`,
      detailSchema,
      { signal: controller.signal },
    )
      .then((result) => {
        if (alive.current && !controller.signal.aborted) {
          if (result.consent_id !== selected.consent_id) {
            setMessage("读取到的核验编号不一致。");
            return;
          }
          setDetail(result);
          setBlocked(false);
        }
      })
      .catch((error) => {
        if (alive.current && !controller.signal.aborted) {
          setDetail(null);
          setMessage(workflowError(error, "读取"));
        }
      });
    return () => {
      alive.current = false;
      controller.abort();
      requestAbort.current?.abort();
    };
  }, [selected.consent_id, read, refresh]);
  useEffect(() => {
    const hide = () => {
      if (document.hidden) setIssued(null);
    };
    const clear = () => setIssued(null);
    document.addEventListener("visibilitychange", hide);
    window.addEventListener("pagehide", clear);
    return () => {
      document.removeEventListener("visibilitychange", hide);
      window.removeEventListener("pagehide", clear);
    };
  }, []);
  const expired =
    !!detail &&
    detail.expires_at <= Math.floor(Date.now() / 1000) &&
    !["consumed", "revoked"].includes(detail.status);
  const awaiting =
    !!detail && !expired && detail.status === "awaiting_independent_review";
  const different =
    !!detail && detail.issuer_id !== null && detail.issuer_id !== identity.id;
  const revokeAllowed =
    !!detail &&
    detail.status !== "revoked" &&
    detail.status !== "expired" &&
    !expired;
  async function perform(action: "approve" | "revoke", event: FormEvent) {
    event.preventDefault();
    if (pending.current || !detail || blocked) return;
    if (
      action === "approve" &&
      (!canApprove ||
        !awaiting ||
        !different ||
        !independent ||
        !validReference(reference))
    )
      return;
    if (
      action === "revoke" &&
      (!revokeAllowed || !revokeConfirmed || !validReference(revokeReference))
    )
      return;
    // A successful revocation removes the approval form. Ask before discarding
    // its independent draft, and leave it unchanged if the revocation fails.
    if (
      action === "revoke" &&
      approveForm.current &&
      !confirmFormDiscard(approveForm.current, true)
    )
      return;
    const editor = action === "approve" ? approveEditor : revokeEditor;
    (action === "approve" ? uncertainApprove : uncertainRevoke).current = true;
    editor.markManualDirty();
    const submitted = editor.beginFormSave(
      event.currentTarget as HTMLFormElement,
    );
    pending.current = true;
    setBusy(true);
    setMessage("");
    setIssued(null);
    const abort = new AbortController();
    requestAbort.current = abort;
    const path = `${route}/${encodeURIComponent(detail.consent_id)}`;
    try {
      await editor.runPending(async () => {
        if (action === "approve") {
          const result = await read(path + "/approve", confirmationSchema, {
            method: "PUT",
            signal: abort.signal,
            headers: { "Idempotency-Key": crypto.randomUUID() },
            body: JSON.stringify({
              verification_reference: reference.trim(),
              independent_verification_confirmed: independent,
            }),
          });
          if (!alive.current || abort.signal.aborted) return;
          if (result.consent_id !== detail.consent_id)
            throw new Error("响应编号不一致");
          const actual = await read(path, detailSchema, {
            signal: abort.signal,
          });
          if (
            actual.consent_id !== detail.consent_id ||
            actual.status !== "awaiting_guardian_confirmation"
          )
            throw new Error("签发结果待核对");
          if (!alive.current || abort.signal.aborted) return;
          if (document.visibilityState === "visible") {
            setIssued(result);
            setMessage(
              "已签发确认票，待监护本人经核实私有渠道确认；无申请票。",
            );
          } else {
            setMessage(
              "窗口不可见，签发票未显示。核实后撤销旧票、重新核验签发；不可重放。",
            );
          }
          if (editor.commitFormSave(submitted)) {
            uncertainApprove.current = false;
            setReference("");
            setIndependent(false);
          }
          setDetail(actual);
          onChanged();
        } else {
          const result = await read(path + "/revoke", revokeSchema, {
            method: "POST",
            signal: abort.signal,
            body: JSON.stringify({
              verification_reference: revokeReference.trim(),
            }),
          });
          if (!alive.current || abort.signal.aborted) return;
          if (result.consent_id !== detail.consent_id)
            throw new Error("响应编号不一致");
          const actual = await read(path, detailSchema, {
            signal: abort.signal,
          });
          if (
            actual.consent_id !== detail.consent_id ||
            actual.status !== "revoked"
          )
            throw new Error("撤销结果待核对");
          if (!alive.current || abort.signal.aborted) return;
          setMessage("已撤销；禁止新票、补充材料，保留本人查询、撤回。");
          if (editor.commitFormSave(submitted)) {
            uncertainRevoke.current = false;
            setRevokeReference("");
            setRevokeConfirmed(false);
          }
          // The previous approval cannot be replayed after a verified revocation.
          uncertainApprove.current = false;
          approveEditor.clearManualDirty();
          setReference("");
          setIndependent(false);
          setDetail(actual);
          onChanged();
        }
      });
    } catch (error) {
      if (!alive.current || abort.signal.aborted) return;
      setBlocked(true);
      setMessage(
        workflowError(error, action === "approve" ? "独立核验签发" : "撤销") +
          (action === "approve"
            ? " 核实旧票，未取得则撤销重建；旧票不再显示。"
            : ""),
      );
    } finally {
      pending.current = false;
      if (alive.current && !abort.signal.aborted) {
        setBusy(false);
      }
    }
  }
  function close() {
    if (pending.current) return;
    if (approveForm.current && !confirmFormDiscard(approveForm.current, true))
      return;
    if (
      !approveForm.current &&
      (reference || independent || uncertainApprove.current) &&
      !window.confirm("独立核验草稿尚未确认保存，确定放弃吗？")
    )
      return;
    if (revokeForm.current && !confirmFormDiscard(revokeForm.current, true))
      return;
    if (
      !revokeForm.current &&
      (revokeReference || revokeConfirmed || uncertainRevoke.current) &&
      !window.confirm("撤销草稿尚未确认保存，确定放弃吗？")
    )
      return;
    setIssued(null);
    setReference("");
    setRevokeReference("");
    setDetail(null);
    onClose();
  }
  return (
    <section
      className="rights-guardian-workbench"
      aria-labelledby="rights-guardian-detail-heading"
    >
      <header className="rights-guardian-workbench__heading">
        <Button
          type="button"
          variant="outline"
          aria-disabled={busy}
          onClick={close}
        >
          返回核验登记
        </Button>
        <h3 ref={heading} id="rights-guardian-detail-heading" tabIndex={-1}>
          监护同意核验详情
        </h3>
        <p>仅获准独立核验员办理；不展示身份、正文或材料。</p>
      </header>
      <div className="rights-guardian__detail">
        <p className="rights-id">{selected.consent_id}</p>
        {message && <p role="status">{message}</p>}
        {blocked && detail && (
          <Button
            type="button"
            variant="outline"
            disabled={busy}
            onClick={() => {
              setIssued(null);
              setRefresh((value) => value + 1);
            }}
          >
            重新读取核验记录
          </Button>
        )}
        {issued && (
          <section
            className="rights-guardian__secret"
            aria-label="一次性监护确认票"
          >
            <h3>确认票只在本次打开的窗口显示</h3>
            <p>
              仅经核验私有渠道交监护本人。勿公开、上传、转交未核实者或存公共剪贴板。监护人自留票用于撤销；关闭不再返回。
            </p>
            <dl>
              <dt>登记编号</dt>
              <dd>{issued.consent_id}</dd>
              <dt>确认票有效至</dt>
              <dd>{formatTime(issued.expires_at)}</dd>
              <dt>一次性确认票</dt>
              <dd>
                <Input
                  aria-label="一次性监护确认票"
                  data-dirty-ignore
                  readOnly
                  value={issued.guardian_confirmation_token}
                  autoComplete="off"
                  spellCheck={false}
                  onFocus={(event) => event.currentTarget.select()}
                />
              </dd>
            </dl>
            <Button
              type="button"
              variant="outline"
              onClick={() => setIssued(null)}
            >
              已妥善交付或不再显示
            </Button>
          </section>
        )}
        {!detail ? (
          message ? (
            <Button
              type="button"
              variant="outline"
              disabled={busy}
              onClick={() => {
                setMessage("");
                setRefresh((value) => value + 1);
              }}
            >
              重新读取核验记录
            </Button>
          ) : (
            <LoadingState label="正在读取核验记录" />
          )
        ) : (
          <>
            <dl className="rights-guardian__facts">
              <dt>核验状态</dt>
              <dd>{expired ? "已过期" : states[detail.status]}</dd>
              <dt>事项用途</dt>
              <dd>{labels[detail.type]}</dd>
              <dt>告知版本</dt>
              <dd>{detail.notice_version}</dd>
              <dt>初次登记人员</dt>
              <dd>
                {detail.issuer_id
                  ? detail.issuer_id === identity.id
                    ? "本人"
                    : `账号 #${detail.issuer_id}`
                  : "未登记"}
              </dd>
              <dt>核验依据索引</dt>
              <dd>
                {validReference(detail.verification_reference)
                  ? detail.verification_reference
                  : "非中性索引，请经批准独立保管渠道核验。"}
              </dd>
              <dt>独立核验人员</dt>
              <dd>
                {detail.approved_by
                  ? `账号 #${detail.approved_by}`
                  : "待独立核验"}
              </dd>
              {detail.approval_reference && (
                <>
                  <dt>独立核验依据索引</dt>
                  <dd>
                    {validReference(detail.approval_reference)
                      ? detail.approval_reference
                      : "非中性索引，请经批准独立保管渠道核验。"}
                  </dd>
                </>
              )}
            </dl>
            {awaiting &&
              (!different ? (
                <p>初次登记人不得核验自己登记的事项；转另一获准人员。</p>
              ) : !canApprove ? (
                <p>核验暂停，不签发。</p>
              ) : (
                !issued && (
                  <form
                    ref={approveForm}
                    className="rights-guardian__form"
                    aria-label="独立核验签发确认票"
                    autoComplete="off"
                    onSubmit={(event) => void perform("approve", event)}
                  >
                    <h3>第二步 · 独立核验</h3>
                    <fieldset disabled={busy || blocked}>
                      <ReferenceField
                        label="独立核验中性证据索引"
                        hint="核实同一证据并录入独立索引；勿照抄结论或填身份。"
                        value={reference}
                        change={(value) => {
                          approveEditor.markDirty();
                          setReference(value);
                        }}
                      />
                      <Attestation
                        checked={independent}
                        change={(value) => {
                          approveEditor.markDirty();
                          setIndependent(value);
                        }}
                      >
                        我已独立核实真实监护关系及事项同意，具备已核验私有渠道交本人确认。
                      </Attestation>
                      <Button
                        type="submit"
                        disabled={
                          busy || !independent || !validReference(reference)
                        }
                      >
                        签发监护本人确认票
                      </Button>
                    </fieldset>
                  </form>
                )
              ))}
            {revokeAllowed && (
              <form
                ref={revokeForm}
                className="rights-guardian__form"
                aria-label="依法撤销监护同意"
                autoComplete="off"
                onSubmit={(event) => void perform("revoke", event)}
              >
                <h3>撤销核验或监护同意</h3>
                <p>依法核实撤销或失效依据；勿填监护人身份。</p>
                <fieldset disabled={busy || blocked}>
                  <ReferenceField
                    label="撤销核验中性证据索引"
                    value={revokeReference}
                    change={(value) => {
                      revokeEditor.markDirty();
                      setRevokeReference(value);
                    }}
                  />
                  <Attestation
                    checked={revokeConfirmed}
                    change={(value) => {
                      revokeEditor.markDirty();
                      setRevokeConfirmed(value);
                    }}
                  >
                    已依法核实真实撤销依据，确认撤销。
                  </Attestation>
                  <Button
                    type="submit"
                    variant="outline"
                    disabled={
                      busy ||
                      !revokeConfirmed ||
                      !validReference(revokeReference)
                    }
                  >
                    登记撤销
                  </Button>
                </fieldset>
              </form>
            )}
          </>
        )}
      </div>
    </section>
  );
}
