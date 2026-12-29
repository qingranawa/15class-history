import { useRef, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Checkbox, FormField, Input } from "@/components/ui/controls";
import { PasswordInput } from "@/components/ui/password-input";
import {
  GuardianConfirmation,
  GuardianRevocation,
} from "./GuardianConfirmation";
import { TicketFields, ReportFields } from "./RightsFields";
import { useSession } from "@/session/session-context";
import {
  displayTime,
  encodeFiles,
  guestRequest,
  guardianVerificationSchema,
  isReceiptToken,
  issueName,
  recordId,
  reportCategories,
  issueTypes,
  newReceiptToken,
  post,
  receiptSchema,
  safeError,
  statusLabel,
  validateFiles,
  type IssueType,
  type Receipt,
  type RightsNotice,
} from "./rights-model";

export function AttachmentInput({
  files,
  onChange,
  notice,
  disabled,
}: {
  files: File[];
  onChange: (files: File[]) => void;
  notice: RightsNotice;
  disabled: boolean;
}) {
  return (
    <div>
      <FormField
        label="相关材料（选填）"
        hint={`最多 ${notice.attachments.max_count} 个附件，每个不超过 ${Math.floor(notice.attachments.max_bytes / 1024)} KB。`}
      >
        <Input
          type="file"
          multiple
          accept={notice.attachments.types.join(",")}
          disabled={disabled}
          onChange={(event) => {
            onChange(Array.from(event.currentTarget.files ?? []));
            event.currentTarget.value = "";
          }}
        />
      </FormField>
      {files.length > 0 && (
        <ul className="rights-file-list">
          {files.map((file, index) => (
            <li key={`${file.name}-${index}`}>
              <span>{file.name}</span>
              <Button
                variant="outline"
                size="sm"
                type="button"
                disabled={disabled}
                onClick={() => onChange(files.filter((_, i) => i !== index))}
              >
                移除
              </Button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function ReceiptPanel({
  receipt,
  type,
  onTrack,
}: {
  receipt: Receipt;
  type: IssueType | "";
  onTrack: () => void;
}) {
  const [copy, setCopy] = useState("");
  return (
    <section
      className="rights-form"
      role="status"
      aria-labelledby="rights-receipt-heading"
    >
      <h2 id="rights-receipt-heading">工单已登记</h2>
      <p>
        工单编号：<strong>{receipt.case_id}</strong>
      </p>
      <p>
        事项类型：{issueName(receipt.type ?? type)}
        <br />
        当前状态：{statusLabel(receipt.display_status || receipt.status)} ·{" "}
        {displayTime(receipt.created_at)}
      </p>
      <p>
        请妥善保管事项编号及查询凭证，凭证不会放入页面链接。未登录提交也可以据此查询、补充材料与撤回。
      </p>
      <FormField label="安全查询凭证">
        <PasswordInput
          readOnly
          value={receipt.receipt_token}
          autoComplete="off"
        />
      </FormField>
      <div className="rights-actions">
        <Button
          variant="outline"
          onClick={() => {
            void navigator.clipboard
              .writeText(`${receipt.case_id}\n${receipt.receipt_token}`)
              .then(
                () => setCopy("已复制编号及凭证，请仅自行保管。"),
                () => setCopy("无法自动复制，请手动保存编号及凭证。"),
              );
          }}
        >
          复制编号及凭证
        </Button>
        <Button className="rights-primary" onClick={onTrack}>
          查询本工单
        </Button>
      </div>
      <p aria-live="polite">{copy}</p>
    </section>
  );
}

export function RightsApplication({
  type,
  report,
  linkedRecord,
  appealCase,
  notice,
  onReceipt,
}: {
  type: IssueType | "";
  report: boolean;
  linkedRecord?: number | undefined;
  appealCase?: string | undefined;
  notice: RightsNotice | null;
  onReceipt: (receipt: Receipt) => void;
}) {
  const { snapshot, request } = useSession();
  const [details, setDetails] = useState<Record<string, string>>({});
  const [record, setRecord] = useState(
    linkedRecord ? String(linkedRecord) : "",
  );
  const [anonymous, setAnonymous] = useState(false);
  const [related, setRelated] = useState("");
  const [description, setDescription] = useState("");
  const [action, setAction] = useState("");
  const [contact, setContact] = useState("");
  const [files, setFiles] = useState<File[]>([]);
  const [consent, setConsent] = useState(false);
  const [age, setAge] = useState<"" | "self" | "guardian">("");
  const [guardianToken, setGuardianToken] = useState("");
  const [commitment, setCommitment] = useState("");
  const [verified, setVerified] = useState<{
    type: IssueType;
    version: string;
    ticket: string;
  } | null>(null);
  const [guardianBusy, setGuardianBusy] = useState(false);
  const [consentVersion, setConsentVersion] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const attempt = useRef<{ key: string; token: string } | null>(null);
  const sending = useRef(false);
  const selected = issueTypes.find((item) => item.id === type);
  const isReport = type === "record_report" || type === "staff_report";
  const anonymousReport = isReport && anonymous;
  const needsContact = isReport && !anonymous && !snapshot.identity;
  const allowed = Boolean(
    notice?.open &&
    notice.privacy_notice.trim() &&
    notice.types.some((item) => item.id === type),
  );
  const activeConsent = consent && consentVersion === notice?.notice_version;
  const guardianAvailable = Boolean(
    notice?.open && notice.guardian_consent_enabled && notice.confirmed_contact,
  );
  const guardianReady = Boolean(
    age === "guardian" &&
    guardianAvailable &&
    verified?.type === type &&
    verified?.version === notice?.notice_version &&
    verified?.ticket === guardianToken.trim(),
  );
  const ageReady = age === "self" || guardianReady;
  function clearDraft() {
    setDetails({});
    setRelated("");
    setDescription("");
    setAction("");
    setContact("");
    setFiles([]);
    setConsent(false);
  }
  function chooseAge(value: "self" | "guardian") {
    if (age === value) return;
    clearDraft();
    setAge(value);
    setVerified(null);
    setGuardianToken("");
    setCommitment("");
    setError("");
  }
  async function prepareGuardian() {
    if (!guardianAvailable || !type || guardianBusy) return;
    clearDraft();
    setGuardianToken("");
    setVerified(null);
    setError("");
    setGuardianBusy(true);
    try {
      const transaction = attempt.current ?? {
        key: crypto.randomUUID(),
        token: newReceiptToken(),
      };
      attempt.current = transaction;
      const digest = new Uint8Array(
        await crypto.subtle.digest(
          "SHA-256",
          new TextEncoder().encode(transaction.token),
        ),
      );
      setCommitment(
        Array.from(digest, (byte) => byte.toString(16).padStart(2, "0")).join(
          "",
        ),
      );
    } catch {
      setError(
        "当前浏览器无法生成安全核验承诺码，请使用安全的现代浏览器或已确认的替代渠道。",
      );
    } finally {
      setGuardianBusy(false);
    }
  }
  async function verifyGuardian() {
    if (
      !guardianAvailable ||
      !notice ||
      !type ||
      guardianBusy ||
      !commitment ||
      !attempt.current
    )
      return;
    const ticket = guardianToken.trim();
    if (!isReceiptToken(ticket) || ticket === attempt.current.token) {
      setError("请输入核验人员交付的有效监护同意票据。");
      return;
    }
    setVerified(null);
    clearDraft();
    setError("");
    setGuardianBusy(true);
    try {
      await guestRequest(
        "/api/rights/guardian/verify",
        guardianVerificationSchema,
        post({
          type,
          notice_version: notice.notice_version,
          receipt_token: attempt.current.token,
          guardian_consent_token: ticket,
        }),
      );
      setVerified({ type, version: notice.notice_version, ticket });
    } catch (failure) {
      setError(
        "监护同意票据未通过实际核验，当前不能填写或上传申请资料。" +
          safeError(failure),
      );
    } finally {
      setGuardianBusy(false);
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (
      sending.current ||
      !selected ||
      !notice ||
      !allowed ||
      !activeConsent ||
      !ageReady
    )
      return;
    if (anonymousReport && !notice.anonymous_submission_enabled) {
      setError("匿名举报尚未获准开放。请选择其他适用的办理方式。");
      return;
    }
    if (needsContact && !contact.trim()) {
      setError("请提供实名举报的必要核验联系方式，或在获准时选择匿名举报。");
      return;
    }
    if (
      isReport &&
      !reportCategories.some(([key]) => key === details.report_category)
    ) {
      setError("请选择举报分类。");
      return;
    }
    const resolvedRecord = record.trim() ? recordId(record.trim()) : undefined;
    if (record.trim() && resolvedRecord === undefined) {
      setError("请填写有效的史事编号，或留空并提供线索。");
      return;
    }
    const fileError = validateFiles(files, notice.attachments);
    if (fileError) {
      setError(fileError);
      return;
    }
    if (snapshot.identity && !request) {
      setError("正在确认账户会话，请稍后重试。");
      return;
    }
    const transaction = attempt.current ?? {
      key: crypto.randomUUID(),
      token: newReceiptToken(),
    };
    attempt.current = transaction;
    sending.current = true;
    setBusy(true);
    setError("");
    try {
      const fields = Object.fromEntries(
        selected.fields
          .map(([key]) => [
            key,
            (key === "original_case_id"
              ? (details[key] ?? appealCase ?? "")
              : (details[key] ?? "")
            ).trim(),
          ])
          .filter(([, value]) => value),
      );
      if (
        !resolvedRecord &&
        ![
          related,
          description,
          action,
          ...Object.entries(fields)
            .filter(([key]) => key !== "report_category")
            .map(([, value]) => value),
        ].some((value) => typeof value === "string" && value.trim())
      ) {
        setError("请提供可识别的事项或史事；无需提交证据或说明删除理由。");
        return;
      }
      const body = {
        type,
        ...(resolvedRecord ? { record_id: resolvedRecord } : {}),
        related_matter: related.trim(),
        description: description.trim(),
        requested_action: action.trim(),
        contact: anonymousReport ? "" : contact.trim(),
        ...(isReport ? { anonymous: anonymousReport } : {}),
        fields,
        attachments: await encodeFiles(files),
        consent: true,
        notice_version: notice.notice_version,
        age_confirmed_14_plus: age === "self",
        ...(guardianReady
          ? { guardian_consent_token: guardianToken.trim() }
          : {}),
        receipt_token: transaction.token,
      };
      const received = await (
        snapshot.identity && request && !anonymousReport
          ? request
          : guestRequest
      )(
        isReport ? "/api/rights/reports" : "/api/rights/cases",
        receiptSchema,
        post(body, transaction.key),
      );
      if (
        received.receipt_token !== transaction.token ||
        (received.type && received.type !== type)
      )
        throw new Error("receipt mismatch");
      attempt.current = null;
      setDescription("");
      setDetails({});
      setRelated("");
      setAction("");
      setContact("");
      setFiles([]);
      setConsent(false);
      onReceipt(received);
    } catch (failure) {
      // Preserve all entered values and the idempotency key on an uncertain outcome.
      setError(safeError(failure));
    } finally {
      sending.current = false;
      setBusy(false);
    }
  }
  return (
    <form
      className="rights-form"
      onSubmit={(event) => {
        void submit(event);
      }}
    >
      <h2>{report ? "监督事项办理" : "工单办理"}</h2>
      {!notice?.open && (
        <p role="status" className="rights-inline-note">
          线上受理所需的正式配置尚未满足，当前不会接收或保存申请资料。
        </p>
      )}
      {notice?.open && !notice.privacy_notice.trim() && (
        <p role="status">个人信息处理说明尚未确认，当前不会接收申请资料。</p>
      )}
      {notice && (
        <GuardianConfirmation key={notice.notice_version} notice={notice} />
      )}
      <GuardianRevocation />
      {selected && (
        <p className="rights-inline-note">
          {issueName(type)}：{selected.description}
        </p>
      )}
      {linkedRecord && (
        <p className="rights-linked-record">已关联史事编号：{linkedRecord}</p>
      )}
      {notice?.open && allowed && (
        <section className="rights-fields" aria-label="线上个人信息处理核验">
          <p className="rights-muted">
            年龄及监护同意核验仅用于线上个人信息处理，不构成权利行使资格限制。
          </p>
          <details className="rights-notice-disclosure">
            <summary>个人信息处理说明</summary>
            <p>{notice.privacy_notice}</p>
          </details>

          <div
            className="rights-actions"
            role="group"
            aria-label="选择核验方式"
          >
            <Button
              type="button"
              variant="outline"
              aria-pressed={age === "self"}
              disabled={busy || guardianBusy}
              onClick={() => chooseAge("self")}
            >
              本人已满14周岁
            </Button>
            <Button
              type="button"
              variant="outline"
              aria-pressed={age === "guardian"}
              disabled={busy || guardianBusy}
              onClick={() => chooseAge("guardian")}
            >
              未满14周岁，监护人同意核验
            </Button>
          </div>
          {age === "guardian" && (
            <div className="rights-guardian">
              {!guardianAvailable ? (
                <p role="status">
                  监护同意线上核验入口尚未获准启用。请勿输入或上传个人信息。
                  {notice.confirmed_contact
                    ? `可联系：${notice.confirmed_contact}`
                    : "替代办理渠道尚待确认。"}
                </p>
              ) : (
                <>
                  <p>
                    请由监护人通过已确认渠道完成同意核验：
                    {notice.confirmed_contact}
                    。先生成并仅向核验人员提供本事项承诺码；保留本页，不要将安全凭证发送给其他人。
                  </p>
                  <Button
                    type="button"
                    variant="outline"
                    disabled={guardianBusy || busy}
                    onClick={() => {
                      void prepareGuardian();
                    }}
                  >
                    生成核验承诺码
                  </Button>
                  {commitment && (
                    <>
                      <FormField label="本事项承诺码（仅交核验人员）">
                        <Input readOnly value={commitment} autoComplete="off" />
                      </FormField>
                      <FormField label="监护同意一次性票据">
                        <PasswordInput
                          value={guardianToken}
                          maxLength={64}
                          autoComplete="off"
                          disabled={busy || guardianBusy}
                          onChange={(event) => {
                            setGuardianToken(event.target.value);
                            setVerified(null);
                            clearDraft();
                          }}
                        />
                      </FormField>
                      <Button
                        type="button"
                        className="rights-primary"
                        disabled={busy || guardianBusy || !guardianToken}
                        onClick={() => {
                          void verifyGuardian();
                        }}
                      >
                        核验监护同意票据
                      </Button>
                      {guardianReady && (
                        <p role="status">
                          监护同意票据已通过实际核验，可以填写本事项资料；提交时服务端仍将再次验证有效性。
                        </p>
                      )}
                    </>
                  )}
                </>
              )}
            </div>
          )}
        </section>
      )}
      {notice?.open && allowed && ageReady && (
        <fieldset disabled={busy} className="rights-fields">
          {report ? (
            <ReportFields
              {...{
                type,
                fields: details,
                setField: (key, value) =>
                  setDetails((previous) => ({ ...previous, [key]: value })),
                record,
                setRecord,
                related,
                setRelated,
                description,
                setDescription,
                action,
                setAction,
                appealCase,
              }}
            />
          ) : (
            <TicketFields
              {...{
                type,
                fields: details,
                setField: (key, value) =>
                  setDetails((previous) => ({ ...previous, [key]: value })),
                record,
                setRecord,
                related,
                setRelated,
                description,
                setDescription,
                action,
                setAction,
                appealCase,
              }}
            />
          )}
          <AttachmentInput
            files={files}
            notice={notice}
            disabled={busy}
            onChange={setFiles}
          />
          {isReport && (
            <div className="rights-fields">
              <p>
                举报身份方式：
                {notice.anonymous_submission_enabled
                  ? "可选择经批准的匿名方式；匿名不绑定账户，不收集联系方式。"
                  : "匿名举报制度配置尚未获准，当前仅提供实名核验方式。"}
              </p>
              <div
                className="rights-actions"
                role="group"
                aria-label="举报身份方式"
              >
                <Button
                  type="button"
                  variant="outline"
                  aria-pressed={!anonymous}
                  onClick={() => setAnonymous(false)}
                >
                  实名举报
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  aria-pressed={anonymous}
                  disabled={!notice.anonymous_submission_enabled}
                  onClick={() => {
                    setAnonymous(true);
                    setContact("");
                  }}
                >
                  匿名举报
                </Button>
              </div>
            </div>
          )}
          {!anonymousReport && (
            <FormField
              label={
                needsContact ? "联系方式（用于实名核验）" : "联系方式（选填）"
              }
              hint="用于必要身份核实或接收办理反馈；也可凭安全查询凭证查看结果。"
            >
              <Input
                value={contact}
                onChange={(e) => setContact(e.target.value)}
                autoComplete="off"
                maxLength={300}
              />
            </FormField>
          )}
          <label className="rights-consent">
            <Checkbox
              checked={activeConsent}
              required
              onChange={(event) => {
                setConsent(event.target.checked);
                setConsentVersion(notice.notice_version);
              }}
            />
            已阅读个人信息处理说明
          </label>
        </fieldset>
      )}
      {error && (
        <p role="alert" className="rights-error">
          {error}
        </p>
      )}
      <Button
        className="rights-primary rights-submit"
        type="submit"
        disabled={
          busy || guardianBusy || !allowed || !activeConsent || !ageReady
        }
      >
        {busy ? "正在登记…" : report ? "提交监督工单" : "提交工单"}
      </Button>
    </form>
  );
}
