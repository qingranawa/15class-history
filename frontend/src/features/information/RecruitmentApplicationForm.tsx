import { useEffect, useRef, useState, type FormEvent } from "react";
import { Link } from "react-router";
import { Copy } from "lucide-react";
import { z } from "zod/mini";
import { useSession } from "@/session/session-context";
import { ApiError } from "@/api/client";
import {
  RecruitmentGuardianConsent,
  type RecruitmentGuardianGrant,
} from "./RecruitmentGuardianConsent";
import { Button } from "@/components/ui/button";
import { Checkbox, Input, Select, Textarea } from "@/components/ui/controls";
import {
  submitRecruitment,
  withdrawRecruitment,
  statusLabels,
  applicationStatusLabels,
  applicationRoleLabel,
  type ApplicationRole,
  type RecruitmentApplication,
  type RecruitmentConfig,
  type RecruitmentReceipt,
  type RecruitmentRole,
  type RevokedRecruitmentGuardian,
} from "./recruitment-data";

export function CopyRecruitmentText({
  value,
  label,
}: {
  value: string;
  label: string;
}) {
  const [feedback, setFeedback] = useState("");
  return (
    <span className="join-copy">
      <Button
        type="button"
        variant="outline"
        size="sm"
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(value);
            setFeedback("已复制");
          } catch {
            setFeedback("无法自动复制，请手动选取文字。");
          }
        }}
      >
        <Copy size={16} aria-hidden="true" /> {label}
      </Button>
      <span role="status">{feedback}</span>
    </span>
  );
}

type Draft = {
  name: string;
  email: string;
  wechat: string;
  reason: string;
  experience: string;
  role_understanding: string;
  materials: string;
  notes: string;
};

const emptyDraft: Draft = {
  name: "",
  email: "",
  wechat: "",
  reason: "",
  experience: "",
  role_understanding: "",
  materials: "",
  notes: "",
};

const limits = {
  name: 80,
  email: 254,
  wechat: 80,
  reason: 2000,
  experience: 2000,
  role_understanding: 2000,
  materials: 4000,
  notes: 1000,
};

const fieldLabels = {
  name: "姓名",
  email: "联系邮箱",
  wechat: "微信号",
  reason: "申请理由",
  experience: "个人经历与特长",
  role_understanding: "岗位理解",
  materials: "必要材料说明（仅文本）",
  notes: "其他说明",
};

function submitError(error: unknown) {
  if (error instanceof ApiError) {
    if (error.status === 429) return "提交过于频繁，请稍后重试。";
    if (error.status === 409 || error.status === 503)
      return "当前招募条件已变化或服务暂不可用，请重新确认岗位与信息处理说明后再试。";
    if (error.status === 400)
      return "申请内容未通过服务端校验，请检查各字段后重试。";
    if (error.status === 401 || error.status === 403)
      return "此申请暂无法受理，请通过已公开的咨询渠道确认。";
  }
  return "未收到申请受理结果。请保留原内容重试，避免重复申请。";
}

function Field({
  name,
  value,
  onChange,
  error,
  disabled,
}: {
  name: keyof Draft;
  value: string;
  onChange: (value: string) => void;
  error?: string | undefined;
  disabled: boolean;
}) {
  const required = ["name", "email", "reason", "role_understanding"].includes(
    name,
  );
  const fieldId = `recruitment-${name}`;
  const props = {
    id: fieldId,
    value,
    required,
    maxLength: limits[name],
    disabled,
    "aria-invalid": error ? true : undefined,
    "aria-describedby": error ? `${fieldId}-error` : undefined,
  };
  return (
    <div
      className={`join-field${["reason", "experience", "notes", "role_understanding", "materials"].includes(name) ? " join-field--wide" : ""}`}
    >
      <label htmlFor={fieldId}>
        {fieldLabels[name]} <span>{required ? "必填" : "选填"}</span>
      </label>
      {[
        "reason",
        "experience",
        "notes",
        "role_understanding",
        "materials",
      ].includes(name) ? (
        <Textarea
          {...props}
          rows={name === "reason" ? 5 : 3}
          onChange={(event) => onChange(event.currentTarget.value)}
        />
      ) : (
        <Input
          {...props}
          type={name === "email" ? "email" : "text"}
          autoComplete={
            name === "email" ? "email" : name === "name" ? "name" : "off"
          }
          onChange={(event) => onChange(event.currentTarget.value)}
        />
      )}
      {error && (
        <p className="join-form-error" id={`${fieldId}-error`}>
          {error}
        </p>
      )}
    </div>
  );
}

const mailLabels = {
  pending: "邮件通知待处理",
  sent: "邮件通知已投递",
  failed: "邮件通知暂未投递，申请已登记",
} as const;

export function RecruitmentApplicationForm({
  config,
  roles,
  selectedRole,
  guardianRevocation,
  withdrawnApplicationId,
  onRoleChange,
  onRefresh,
}: {
  config: RecruitmentConfig | undefined;
  roles: RecruitmentRole[];
  selectedRole: ApplicationRole;
  guardianRevocation: RevokedRecruitmentGuardian | null;
  withdrawnApplicationId: string | null;
  onRoleChange: (role: ApplicationRole) => void;
  onRefresh: () => void;
}) {
  const { snapshot, request } = useSession();
  const [draft, setDraft] = useState<Draft>(emptyDraft);
  const [mode, setMode] = useState<"choose" | "direct" | "guardian">("choose");
  const [guardianGrant, setGuardianGrant] =
    useState<RecruitmentGuardianGrant | null>(null);
  const [guardianNotice, setGuardianNotice] = useState("");
  const [consentedVersion, setConsentedVersion] = useState<string | null>(null);
  const [errors, setErrors] = useState<
    Partial<Record<keyof Draft | "role_id" | "consent", string | undefined>>
  >({});
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const [receipt, setReceipt] = useState<RecruitmentReceipt | null>(null);
  const [receiptGuardianId, setReceiptGuardianId] = useState<string | null>(
    null,
  );
  const active = useRef<AbortController | null>(null);
  const lastAttempt = useRef<{ body: string; key: string } | null>(null);
  const receiptRef = useRef<HTMLHeadingElement>(null);

  useEffect(() => () => active.current?.abort(), []);
  useEffect(() => {
    if (receipt) receiptRef.current?.focus();
  }, [receipt]);
  useEffect(() => {
    if (!withdrawnApplicationId) return;
    setReceipt((current) =>
      current?.application_id === withdrawnApplicationId
        ? {
            ...current,
            status: "withdrawn",
            workflow_status: "withdrawn",
            withdrawal_token: "",
          }
        : current,
    );
  }, [withdrawnApplicationId]);

  // Only a successful server-side withdrawal of the exact same grant can
  // invalidate this tab's draft or supersede an earlier receipt.
  useEffect(() => {
    if (!guardianRevocation) return;
    const { grant_id, application_withdrawn } = guardianRevocation;
    if (receiptGuardianId === grant_id && application_withdrawn) {
      setReceipt((current) =>
        current?.status === "pending"
          ? { ...current, status: "withdrawn", withdrawal_token: "" }
          : current,
      );
    }
    if (guardianGrant?.grant_id === grant_id) {
      active.current?.abort();
      active.current = null;
      setPending(false);
      setGuardianGrant(null);
      setDraft(emptyDraft);
      setConsentedVersion(null);
      setErrors({});
      setError("");
      setGuardianNotice("此监护同意已撤回，请勿再填写申请资料。");
      lastAttempt.current = null;
    }
  }, [guardianRevocation, guardianGrant, receiptGuardianId]);

  // Only an authenticated, roster-verified direct applicant may retrieve their own
  // name for prefill; the returned exam number is not parsed, stored or displayed.
  useEffect(() => {
    if (
      mode !== "direct" ||
      !config?.open ||
      config.workflow_enabled !== true ||
      !snapshot.identity?.rosterVerified ||
      !request
    )
      return;
    const controller = new AbortController();
    void request(
      "/api/auth/roster/identity",
      z.object({
        rosterIdentity: z.nullable(z.object({ legalName: z.string() })),
      }),
      { signal: controller.signal },
    )
      .then((value) => {
        if (controller.signal.aborted || !value.rosterIdentity) return;
        const name = value.rosterIdentity.legalName;
        setDraft((current) => (current.name ? current : { ...current, name }));
      })
      .catch(() => {});
    return () => controller.abort();
  }, [
    mode,
    snapshot.epoch,
    snapshot.identity?.rosterVerified,
    request,
    config?.open,
    config?.workflow_enabled,
  ]);

  const open =
    !!config?.open &&
    config.workflow_enabled === true &&
    !!config.notice_version.trim() &&
    !!config.privacy_notice.trim() &&
    roles.some((role) => role.status === "recruiting");
  const guardianEnabled = open && config?.guardian_consent_enabled === true;
  const guardianValid =
    !!guardianGrant &&
    guardianEnabled &&
    guardianGrant.noticeVersion === config?.notice_version &&
    Date.parse(guardianGrant.expires_at) > Date.now();

  // Keep the verified ticket and all entered information in memory only.
  // Expiry, a disabled policy or a new information notice closes the minor form.
  useEffect(() => {
    if (!guardianGrant || pending || receipt) return;
    const remaining = Date.parse(guardianGrant.expires_at) - Date.now();
    const invalidate = () => {
      setGuardianGrant(null);
      setGuardianNotice("此前的短期申请凭据已失效，请重新办理监护核验。");
      setDraft(emptyDraft);
      setConsentedVersion(null);
      lastAttempt.current = null;
      setError("");
    };
    if (
      !guardianEnabled ||
      guardianGrant.noticeVersion !== config?.notice_version ||
      remaining <= 0
    ) {
      invalidate();
      return;
    }
    const timer = window.setTimeout(
      invalidate,
      Math.min(remaining, 2_147_483_647),
    );
    return () => window.clearTimeout(timer);
  }, [
    guardianGrant,
    guardianEnabled,
    config?.notice_version,
    pending,
    receipt,
  ]);

  function resetMode() {
    setMode("choose");
    setGuardianGrant(null);
    setGuardianNotice("");
    setDraft(emptyDraft);
    setConsentedVersion(null);
    setErrors({});
    setError("");
    lastAttempt.current = null;
  }

  function changeField(name: keyof Draft, value: string) {
    setDraft((current) => ({ ...current, [name]: value }));
    setErrors((current) => ({ ...current, [name]: undefined }));
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (
      !open ||
      !config ||
      active.current ||
      receipt ||
      (mode !== "direct" &&
        !(mode === "guardian" && guardianValid && guardianGrant))
    )
      return;
    const clean = Object.fromEntries(
      Object.entries(draft).map(([key, value]) => [key, value.trim()]),
    ) as Draft;
    const fields: typeof errors = {};
    for (const name of Object.keys(clean) as (keyof Draft)[]) {
      if (
        ["name", "email", "reason", "role_understanding"].includes(name) &&
        !clean[name]
      )
        fields[name] = `请填写${fieldLabels[name]}`;
      else if ([...clean[name]].length > limits[name])
        fields[name] = `请勿超过 ${limits[name]} 字符`;
    }
    if (clean.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/u.test(clean.email))
      fields.email = "请输入有效的联系邮箱";
    if (
      selectedRole !== "undecided" &&
      !roles.some(
        (role) => role.id === selectedRole && role.status === "recruiting",
      )
    )
      fields.role_id = "该岗位未开放申请，请重新选择";
    if (consentedVersion !== config.notice_version)
      fields.consent = "请阅读并确认当前版本的信息处理说明及编纂宪章";
    setErrors(fields);
    if (Object.keys(fields).length) {
      setError("请检查标注的字段后再提交。");
      const first = Object.keys(fields)[0];
      document.getElementById(`recruitment-${first}`)?.focus();
      return;
    }
    const application: RecruitmentApplication = {
      name: clean.name,
      email: clean.email,
      role_id: selectedRole,
      reason: clean.reason,
      ...(clean.wechat ? { wechat: clean.wechat } : {}),
      ...(clean.experience ? { experience: clean.experience } : {}),
      role_understanding: clean.role_understanding,
      ...(clean.materials ? { materials: clean.materials } : {}),
      ...(clean.notes ? { notes: clean.notes } : {}),
      notice_version: config.notice_version,
      consent: true,
      ...(mode === "guardian" && guardianGrant
        ? {
            age_14_or_over: false as const,
            guardian_grant_id: guardianGrant.grant_id,
            guardian_consent_token: guardianGrant.guardian_consent_token,
          }
        : { age_14_or_over: true as const }),
    };
    setReceiptGuardianId(
      application.age_14_or_over ? null : application.guardian_grant_id,
    );
    const body = JSON.stringify(application);
    if (lastAttempt.current?.body !== body)
      lastAttempt.current = { body, key: crypto.randomUUID() };
    const controller = new AbortController();
    active.current = controller;
    setPending(true);
    setError("");
    try {
      const result = await submitRecruitment(
        application,
        lastAttempt.current.key,
        controller.signal,
        snapshot.status === "authenticated" && request ? request : undefined,
      );
      if (controller.signal.aborted) return;
      setReceipt(result);
      setGuardianGrant(null);
      setDraft(emptyDraft);
      setConsentedVersion(null);
      lastAttempt.current = null;
    } catch (cause) {
      if (!controller.signal.aborted) {
        setError(submitError(cause));
        if (
          mode === "guardian" &&
          cause instanceof ApiError &&
          [401, 403].includes(cause.status)
        ) {
          setGuardianGrant(null);
          setGuardianNotice(
            "此前监护凭据未能通过服务端许可核验，请重新办理监护核验。",
          );
          setDraft(emptyDraft);
          setConsentedVersion(null);
          lastAttempt.current = null;
        }
        if (cause instanceof ApiError && [409, 503].includes(cause.status))
          onRefresh();
      }
    } finally {
      if (active.current === controller) {
        active.current = null;
        setPending(false);
      }
    }
  }

  if (receipt) {
    return (
      <div className="join-receipt" aria-live="polite">
        <h3 ref={receiptRef} tabIndex={-1}>
          {receipt.status === "withdrawn" ? "申请已撤回" : "申请已受理"}
        </h3>
        <p>
          申请编号：
          <strong className="join-reference">{receipt.application_id}</strong>
        </p>
        {receipt.status !== "withdrawn" && (
          <>
            {receipt.role_id && (
              <p>申请岗位：{applicationRoleLabel(receipt.role_id)}</p>
            )}
            {receipt.created_at && <p>申请时间：{receipt.created_at}</p>}
            <p>
              审核状态：
              {
                applicationStatusLabels[
                  receipt.workflow_status ?? receipt.status
                ]
              }
              。{mailLabels[receipt.mail_status]}。
            </p>
            <p>
              受理不代表正式任命，也不会自动授予成员权限。请自行保存申请编号及撤回凭据，切勿转发给他人。
            </p>
            <div className="join-receipt__credential">
              <span>撤回凭据</span>
              <code className="join-reference">{receipt.withdrawal_token}</code>
              <CopyRecruitmentText
                value={`${receipt.application_id}\n${receipt.withdrawal_token}`}
                label="复制编号及凭据"
              />
            </div>
            <Button asChild variant="outline">
              <Link
                to={
                  snapshot.status === "authenticated"
                    ? "/joinus/apply/" +
                      encodeURIComponent(receipt.application_id)
                    : "/joinus/apply?view=mine"
                }
              >
                {snapshot.status === "authenticated"
                  ? "查看申请详情"
                  : "查询申请进度"}
              </Link>
            </Button>
            <Button
              asChild
              variant="outline"
              className="join-button join-button--outline"
            >
              <a href="#join-withdrawal">需要撤回申请</a>
            </Button>
          </>
        )}
      </div>
    );
  }

  if (!open) {
    return (
      <div className="join-intake-closed">
        <h3>在线招募申请当前未开放</h3>
        <p>
          请先了解岗位与宪章。招募开放后，将在此处提供正式申请表。当前不会收集申请资料。
        </p>
        <Button type="button" variant="outline" onClick={onRefresh}>
          刷新招募状态
        </Button>
        <Button asChild variant="unstyled" className="join-inline">
          <Link to="/joinus#join-contacts">查看咨询方式</Link>
        </Button>
      </div>
    );
  }

  if (
    mode === "choose" ||
    (mode === "guardian" && !guardianEnabled && !pending)
  )
    return (
      <div className="join-intake-closed">
        <h3>开始在线申请</h3>
        <p>
          未满14周岁的申请者提交个人信息须经监护人同意。这是个人信息保护措施，不是岗位任职条件。未核验监护同意前，请勿填写或发送个人资料。
        </p>
        <Button
          type="button"
          className="join-button"
          onClick={() => setMode("direct")}
        >
          我已满14周岁，继续申请
        </Button>
        {guardianEnabled ? (
          <Button
            type="button"
            variant="outline"
            className="join-button join-button--outline"
            onClick={() => setMode("guardian")}
          >
            未满14周岁，由已核验的监护人办理
          </Button>
        ) : (
          <p>
            在线监护核验入口当前未开放。未满14周岁的申请者可先了解岗位，并由监护人通过已正式公开的咨询渠道联系委员会。
          </p>
        )}
        <Button
          asChild
          variant="outline"
          className="join-button join-button--outline"
        >
          <Link to="/joinus#join-contacts">查看咨询方式</Link>
        </Button>
      </div>
    );

  if (mode === "guardian" && !guardianValid && config && !pending)
    return (
      <RecruitmentGuardianConsent
        key={config.notice_version}
        config={config}
        notice={guardianNotice}
        onConfirmed={(grant) => {
          setGuardianNotice("");
          setGuardianGrant(grant);
        }}
        onCancel={resetMode}
      />
    );

  return (
    <form
      className="join-form"
      noValidate
      onSubmit={submit}
      aria-busy={pending}
    >
      {mode === "guardian" && guardianGrant && (
        <div className="join-privacy" role="status">
          <h3>监护确认已核验</h3>
          <p>
            只填写经正式核验的本次申请人姓名与联系邮箱，不提交身份证或其他无关个人信息。经核验的短期申请凭据将在{" "}
            {new Date(guardianGrant.expires_at).toLocaleString("zh-CN")} 过期。
          </p>
          <p>
            如刷新页面后未完成申请，请由已核验监护人重新使用原监护确认凭据办理，不将申请凭据复制到公开渠道。
          </p>
        </div>
      )}
      <div className="join-fields">
        <Field
          name="name"
          value={draft.name}
          onChange={(value) => changeField("name", value)}
          error={errors.name}
          disabled={pending}
        />
        <div className="join-field">
          <label htmlFor="recruitment-role_id">
            意向岗位 <span>必填</span>
          </label>
          <Select
            id="recruitment-role_id"
            aria-label="意向岗位"
            value={selectedRole}
            disabled={pending}
            onChange={(event) => {
              onRoleChange(event.currentTarget.value as ApplicationRole);
              setErrors((current) => ({ ...current, role_id: undefined }));
            }}
          >
            <option value="undecided">暂未确定</option>
            {roles.map((role) => (
              <option
                key={role.id}
                value={role.id}
                disabled={role.status !== "recruiting"}
              >
                {role.name}
                {role.status === "recruiting"
                  ? ""
                  : `（${statusLabels[role.status]}）`}
              </option>
            ))}
          </Select>
          {errors.role_id && (
            <p className="join-form-error">{errors.role_id}</p>
          )}
        </div>
        {(
          [
            "email",
            "wechat",
            "reason",
            "experience",
            "role_understanding",
            "materials",
            "notes",
          ] as const
        ).map((name) => (
          <Field
            key={name}
            name={name}
            value={draft[name]}
            onChange={(value) => changeField(name, value)}
            error={errors[name]}
            disabled={pending}
          />
        ))}
      </div>
      <div className="join-privacy">
        <h3>申请信息处理说明</h3>
        <p className="join-privacy__notice">{config?.privacy_notice}</p>
        <p>
          说明版本：{config?.notice_version}
          。请勿填写与招募无关的个人信息、他人个人资料或敏感信息。
        </p>
        <Link
          to="/principle"
          className="text-link join-inline"
          target="_blank"
          rel="noopener noreferrer"
        >
          阅读编纂宪章（新标签页）
        </Link>
        <label className="join-consent">
          <Checkbox
            id="recruitment-consent"
            checked={consentedVersion === config?.notice_version}
            disabled={pending}
            onChange={(event) =>
              setConsentedVersion(
                event.currentTarget.checked
                  ? (config?.notice_version ?? null)
                  : null,
              )
            }
            aria-invalid={!!errors.consent}
            aria-describedby={
              errors.consent ? "recruitment-consent-error" : undefined
            }
          />
          <span>
            我已阅读编纂宪章及申请信息处理说明，并确认按该说明提交申请资料。
          </span>
        </label>
        {errors.consent && (
          <p id="recruitment-consent-error" className="join-form-error">
            {errors.consent}
          </p>
        )}
      </div>
      {error && (
        <p role="alert" className="join-form-error">
          {error}
        </p>
      )}
      <Button
        type="button"
        variant="outline"
        disabled={pending}
        onClick={resetMode}
      >
        清空并重新选择办理方式
      </Button>
      <div className="join-form__actions">
        <p>提交后会取得申请编号。请保留受理结果以便后续沟通或撤回。</p>
        <Button type="submit" disabled={pending} className="join-button">
          {pending ? "正在提交…" : "提交申请"}
        </Button>
      </div>
    </form>
  );
}

export function RecruitmentWithdrawal({
  onWithdrawn,
}: {
  onWithdrawn: (applicationId: string) => void;
}) {
  const [applicationId, setApplicationId] = useState("");
  const [token, setToken] = useState("");
  const [pending, setPending] = useState(false);
  const [feedback, setFeedback] = useState("");
  const [done, setDone] = useState(false);
  const active = useRef<AbortController | null>(null);
  useEffect(() => () => active.current?.abort(), []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (active.current || done) return;
    if (!applicationId.trim() || !token.trim()) {
      setFeedback("请填写申请编号及撤回凭据。");
      return;
    }
    const controller = new AbortController();
    active.current = controller;
    setPending(true);
    setFeedback("");
    try {
      const result = await withdrawRecruitment(
        applicationId.trim(),
        token.trim(),
        controller.signal,
      );
      if (!controller.signal.aborted) {
        if (result.application_id !== applicationId.trim())
          throw new Error("Withdrawal receipt mismatch");
        onWithdrawn(result.application_id);
        setApplicationId("");
        setToken("");
        setDone(true);
        setFeedback("撤回申请已受理。");
      }
    } catch {
      if (!controller.signal.aborted)
        setFeedback("无法确认撤回，请检查编号与凭据，稍后重试。");
    } finally {
      if (active.current === controller) {
        active.current = null;
        setPending(false);
      }
    }
  }

  return (
    <details className="join-withdrawal" id="join-withdrawal">
      <summary>撤回已提交的申请</summary>
      <p>
        凭受理时取得的申请编号与撤回凭据办理。凭据仅由申请者自行保管，请勿透露给他人。
      </p>
      {done ? (
        <p role="status">{feedback}</p>
      ) : (
        <form className="join-form" onSubmit={submit} aria-busy={pending}>
          <div className="join-fields">
            <div className="join-field">
              <label htmlFor="withdraw-request-id">申请编号</label>
              <Input
                id="withdraw-request-id"
                required
                value={applicationId}
                disabled={pending}
                maxLength={80}
                autoComplete="off"
                onChange={(event) =>
                  setApplicationId(event.currentTarget.value)
                }
              />
            </div>
            <div className="join-field">
              <label htmlFor="withdraw-request-token">撤回凭据</label>
              <Input
                id="withdraw-request-token"
                type="password"
                required
                value={token}
                disabled={pending}
                maxLength={64}
                autoComplete="off"
                onChange={(event) => setToken(event.currentTarget.value)}
              />
            </div>
          </div>
          {feedback && (
            <p role="alert" className="join-form-error">
              {feedback}
            </p>
          )}
          <Button type="submit" variant="outline" disabled={pending}>
            {pending ? "正在撤回…" : "确认撤回申请"}
          </Button>
        </form>
      )}
    </details>
  );
}
