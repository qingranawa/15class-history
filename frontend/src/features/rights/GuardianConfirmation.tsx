import { useRef, useState } from "react";
import { z } from "zod/mini";
import { Button } from "@/components/ui/button";
import { Checkbox, FormField, Input } from "@/components/ui/controls";
import { PasswordInput } from "@/components/ui/password-input";
import {
  displayTime,
  guestRequest,
  isReceiptToken,
  issueType,
  issueName,
  post,
  safeError,
  type RightsNotice,
} from "./rights-model";

const confirmationSchema = z.object({
  consent_id: z.string(),
  guardian_consent_token: z.string(),
  expires_at: z.number(),
});
const previewSchema = z.object({
  consent_id: z.string(),
  type: z.string(),
  notice_version: z.string(),
  expires_at: z.number(),
});
type Confirmation = z.infer<typeof confirmationSchema>;
type Preview = z.infer<typeof previewSchema>;

function expiryTime(value: number) {
  const date = new Date(value * 1000);
  return Number.isNaN(date.getTime())
    ? "时间待核实"
    : displayTime(date.toISOString());
}

/** Explicit guardian confirmation after an actual independently approved
 * server preview of the legitimate case purpose. No personal identity data. */
export function GuardianConfirmation({ notice }: { notice: RightsNotice }) {
  const [consentId, setConsentId] = useState("");
  const [confirmationToken, setConfirmationToken] = useState("");
  const [commitment, setCommitment] = useState("");
  const [consent, setConsent] = useState(false);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [result, setResult] = useState<Confirmation | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const lock = useRef(false);
  const enabled = Boolean(
    notice.open && notice.guardian_consent_enabled && notice.confirmed_contact,
  );

  function resetPreview() {
    setPreview(null);
    setConsent(false);
    setMessage("");
  }
  function inputBody() {
    return {
      consent_id: consentId.trim(),
      guardian_confirmation_token: confirmationToken.trim(),
      receipt_commitment: commitment.trim(),
      notice_version: notice.notice_version,
    };
  }
  function inputsValid() {
    if (
      !/^GC-[0-9a-f]{32}$/.test(consentId.trim()) ||
      !isReceiptToken(confirmationToken.trim()) ||
      !isReceiptToken(commitment.trim())
    ) {
      setMessage("请核对核验人员交付的事项标识、监护确认凭证及本事项承诺码。");
      return false;
    }
    return true;
  }
  async function inspect() {
    if (lock.current || !enabled || !inputsValid()) return;
    lock.current = true;
    setBusy(true);
    resetPreview();
    try {
      const received = await guestRequest(
        "/api/rights/guardian/preview",
        previewSchema,
        post(inputBody()),
      );
      if (
        received.consent_id !== consentId.trim() ||
        received.notice_version !== notice.notice_version ||
        !issueType(received.type)
      )
        throw new Error("preview mismatch");
      setPreview(received);
    } catch (failure) {
      setMessage("监护确认凭证未通过实际核验。 " + safeError(failure));
    } finally {
      setBusy(false);
      lock.current = false;
    }
  }
  async function confirm() {
    if (
      lock.current ||
      !enabled ||
      !consent ||
      !preview ||
      preview.consent_id !== consentId.trim() ||
      preview.notice_version !== notice.notice_version ||
      !inputsValid()
    )
      return;
    lock.current = true;
    setBusy(true);
    setMessage("");
    try {
      const received = await guestRequest(
        "/api/rights/guardian/confirm",
        confirmationSchema,
        post({ ...inputBody(), consent: true }),
      );
      if (
        received.consent_id !== consentId.trim() ||
        !isReceiptToken(received.guardian_consent_token)
      )
        throw new Error("response mismatch");
      setResult(received);
      setConfirmationToken("");
      setCommitment("");
      setPreview(null);
    } catch (failure) {
      setMessage("未能确认监护同意。" + safeError(failure));
    } finally {
      setBusy(false);
      lock.current = false;
    }
  }
  if (!enabled) return null;
  return (
    <details className="rights-guardian-confirm">
      <summary>监护人本人确认（已获独立核验的确认凭证）</summary>
      <div className="rights-guardian">
        <p>
          本区仅供已经通过已确认渠道独立核验的监护人本人操作。无需填写本人身份信息或个人证件；请核对相应事项用途及个人信息处理说明后亲自作出确认。
        </p>
        {result ? (
          <div className="rights-fields">
            <p role="status">
              监护同意已登记，提交票已获得。有效期以实际服务端返回为准：
              {expiryTime(result.expires_at)}。
            </p>
            <FormField label="本事项监护同意提交票">
              <PasswordInput
                readOnly
                value={result.guardian_consent_token}
                autoComplete="off"
              />
            </FormField>
            <p className="rights-muted">
              请仅通过已核验的私有渠道将本次提交票安全交付对应申请人，不要公开分享。申请人仍需在提交前核验本票据。监护人本人应独立安全保管原确认凭证、事项标识和承诺码以便撤销，不应索取申请人的私有查询凭证。
            </p>
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                void navigator.clipboard
                  .writeText(result.guardian_consent_token)
                  .then(
                    () => setMessage("已复制提交票，请安全交付。"),
                    () => setMessage("无法自动复制，请手动保存提交票。"),
                  );
              }}
            >
              复制监护同意提交票
            </Button>
          </div>
        ) : (
          <div className="rights-fields">
            <FormField label="监护同意核验事项标识">
              <Input
                value={consentId}
                maxLength={35}
                autoComplete="off"
                disabled={busy}
                onChange={(event) => {
                  setConsentId(event.target.value);
                  resetPreview();
                }}
              />
            </FormField>
            <FormField label="监护人本人确认凭证">
              <PasswordInput
                value={confirmationToken}
                maxLength={64}
                autoComplete="off"
                disabled={busy}
                onChange={(event) => {
                  setConfirmationToken(event.target.value);
                  resetPreview();
                }}
              />
            </FormField>
            <FormField label="本事项承诺码">
              <Input
                value={commitment}
                maxLength={64}
                autoComplete="off"
                disabled={busy}
                onChange={(event) => {
                  setCommitment(event.target.value);
                  resetPreview();
                }}
              />
            </FormField>
            <Button
              type="button"
              variant="outline"
              disabled={busy}
              onClick={() => {
                void inspect();
              }}
            >
              核验并查看本事项用途
            </Button>
            {preview && (
              <>
                <div className="rights-inline-note">
                  <p>
                    本事项用途：<strong>{issueName(preview.type)}</strong>
                  </p>
                  <p>正式告知版本：{preview.notice_version}</p>
                  <p>确认凭证有效期：{expiryTime(preview.expires_at)}</p>
                  <p>个人信息处理说明：{notice.privacy_notice}</p>
                </div>
                <label className="rights-consent">
                  <Checkbox
                    checked={consent}
                    disabled={busy}
                    onChange={(event) => setConsent(event.target.checked)}
                  />
                  我作为已核验的监护人本人，已阅读上述实际事项用途及个人信息处理说明，自愿确认本事项的个人信息处理同意。
                </label>
                <Button
                  type="button"
                  className="rights-primary"
                  disabled={busy || !consent}
                  onClick={() => {
                    void confirm();
                  }}
                >
                  {busy ? "核实并登记同意…" : "由监护人本人确认同意"}
                </Button>
              </>
            )}
          </div>
        )}
        {message && (
          <p aria-live="polite" className="rights-muted">
            {message}
          </p>
        )}
      </div>
    </details>
  );
}

const revokeSchema = z.object({ revoked: z.literal(true) });

/** Revocation remains available by original independently verified guardian
 * credentials even after the acceptance channel is closed or policy changes. */
export function GuardianRevocation({
  standalone = false,
}: { standalone?: boolean } = {}) {
  const [consentId, setConsentId] = useState("");
  const [confirmationToken, setConfirmationToken] = useState("");
  const [commitment, setCommitment] = useState("");
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const lock = useRef(false);
  async function revoke() {
    if (lock.current || !consent) return;
    if (
      !/^GC-[0-9a-f]{32}$/.test(consentId.trim()) ||
      !isReceiptToken(confirmationToken.trim()) ||
      !isReceiptToken(commitment.trim())
    ) {
      setMessage("请核对监护人原确认凭证、事项标识与承诺码。");
      return;
    }
    lock.current = true;
    setBusy(true);
    setMessage("");
    try {
      await guestRequest(
        "/api/rights/guardian/revoke",
        revokeSchema,
        post({
          consent_id: consentId.trim(),
          guardian_confirmation_token: confirmationToken.trim(),
          receipt_commitment: commitment.trim(),
        }),
      );
      setMessage(
        "监护同意已实际撤销。此事项新增补充材料将被限制，历史办理记录及查询、撤回权利保留。",
      );
      setConsent(false);
      setConsentId("");
      setConfirmationToken("");
      setCommitment("");
    } catch (failure) {
      setMessage("未能确认撤销监护同意。" + safeError(failure));
    } finally {
      setBusy(false);
      lock.current = false;
    }
  }
  return (
    <details className="rights-guardian-confirm" open={standalone || undefined}>
      <summary>监护人撤销同意</summary>
      <div className="rights-guardian">
        <p>
          监护人可凭独立核验时已保管的事项标识、原确认凭证与承诺码，撤销本人作出的监护同意，不需要索取申请人的私有查询凭证。
        </p>
        <FormField label="撤销事项标识">
          <Input
            value={consentId}
            maxLength={35}
            autoComplete="off"
            disabled={busy}
            onChange={(event) => setConsentId(event.target.value)}
          />
        </FormField>
        <FormField label="用于撤销的原监护确认凭证">
          <PasswordInput
            value={confirmationToken}
            maxLength={64}
            autoComplete="off"
            disabled={busy}
            onChange={(event) => setConfirmationToken(event.target.value)}
          />
        </FormField>
        <FormField label="撤销事项承诺码">
          <Input
            value={commitment}
            maxLength={64}
            autoComplete="off"
            disabled={busy}
            onChange={(event) => setCommitment(event.target.value)}
          />
        </FormField>
        <label className="rights-consent">
          <Checkbox
            checked={consent}
            disabled={busy}
            onChange={(event) => setConsent(event.target.checked)}
          />
          我确认撤销本人对该事项的监护同意，并知悉撤销后该事项将不再接收新增补充材料。
        </label>
        <Button
          type="button"
          variant="destructive"
          disabled={busy || !consent}
          onClick={() => {
            void revoke();
          }}
        >
          {busy ? "核验撤销…" : "确认撤销监护同意"}
        </Button>
        {message && <p role="status">{message}</p>}
      </div>
    </details>
  );
}
