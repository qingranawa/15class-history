import { useEffect, useRef, useState, type FormEvent } from "react";
import { Link } from "react-router";
import { Button } from "@/components/ui/button";
import { Checkbox, Input } from "@/components/ui/controls";
import {
  confirmRecruitmentGuardian,
  revokeRecruitmentGuardian,
  type RevokedRecruitmentGuardian,
  type ConfirmedRecruitmentGuardian,
  type RecruitmentConfig,
} from "./recruitment-data";

const grantPattern =
  /^RG-[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/u;
const secretPattern = /^[a-f0-9]{64}$/u;

export type RecruitmentGuardianGrant = ConfirmedRecruitmentGuardian & {
  noticeVersion: string;
};

/** No under-14 application data is requested until the server verifies the
 * independent grant and the already-verified guardian confirms the notice. */
export function RecruitmentGuardianConsent({
  config,
  onConfirmed,
  onCancel,
  notice,
}: {
  config: RecruitmentConfig;
  onConfirmed: (grant: RecruitmentGuardianGrant) => void;
  onCancel: () => void;
  notice?: string;
}) {
  const [grantId, setGrantId] = useState("");
  const [token, setToken] = useState("");
  const [consent, setConsent] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const active = useRef<AbortController | null>(null);
  useEffect(() => () => active.current?.abort(), []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (
      active.current ||
      !config.open ||
      config.guardian_consent_enabled !== true
    )
      return;
    const id = grantId.trim();
    const credential = token.trim();
    if (!grantPattern.test(id) || !secretPattern.test(credential) || !consent) {
      setError(
        "请填写经核验的监护确认编号及凭据，并明确阅读和确认信息处理说明。",
      );
      return;
    }
    const controller = new AbortController();
    active.current = controller;
    setPending(true);
    setError("");
    try {
      const verified = await confirmRecruitmentGuardian(
        id,
        credential,
        config.notice_version,
        controller.signal,
      );
      if (controller.signal.aborted) return;
      const expiry = Date.parse(verified.expires_at);
      if (
        verified.grant_id !== id ||
        !secretPattern.test(verified.guardian_consent_token) ||
        !Number.isFinite(expiry) ||
        expiry <= Date.now()
      ) {
        setError("监护确认未取得有效的申请凭据，请通过已确认的咨询渠道核对。");
        return;
      }
      setToken("");
      setGrantId("");
      onConfirmed({ ...verified, noticeVersion: config.notice_version });
    } catch {
      if (!controller.signal.aborted)
        setError(
          "未能完成监护确认。请核对原核验凭据或通过已确认的咨询渠道处理。此处不会收集未成年人申请资料。",
        );
    } finally {
      if (active.current === controller) {
        active.current = null;
        setPending(false);
      }
    }
  }

  return (
    <form className="join-form" onSubmit={submit} aria-busy={pending}>
      <h3>未满14周岁 · 监护人确认</h3>
      {notice && <p role="status">{notice}</p>}
      <p>
        请由已经通过委员会正式核验流程的监护人办理。确认编号及凭据须从经核实的独立私有渠道获得；本页不采集身份证、出生日期、监护人姓名、联系方式或其他核验材料。
      </p>
      <p>
        没有正式核验凭据时，不要在此填写未成年人个人信息。可先了解岗位，或由监护人通过已正式公开的咨询方式联系委员会。
      </p>
      <div className="join-fields">
        <div className="join-field">
          <label htmlFor="guardian-grant-id">监护确认编号</label>
          <Input
            id="guardian-grant-id"
            value={grantId}
            disabled={pending}
            required
            maxLength={39}
            autoComplete="off"
            onChange={(event) => setGrantId(event.currentTarget.value)}
          />
        </div>
        <div className="join-field">
          <label htmlFor="guardian-confirmation-token">监护确认凭据</label>
          <Input
            id="guardian-confirmation-token"
            type="password"
            value={token}
            disabled={pending}
            required
            maxLength={64}
            autoComplete="off"
            onChange={(event) => setToken(event.currentTarget.value)}
          />
        </div>
      </div>
      <div className="join-privacy">
        <h3>监护人知情同意说明</h3>
        <p className="join-privacy__notice">{config.privacy_notice}</p>
        <p>
          说明版本：{config.notice_version}
          。请确认处理目的、范围、保存规则及撤回方式。只有实际服务端核验成功后才可填写申请资料。
        </p>
        <Link
          to="/principle"
          target="_blank"
          rel="noopener noreferrer"
          className="text-link join-inline"
        >
          阅读编纂宪章（新标签页）
        </Link>
        <label className="join-consent">
          <Checkbox
            checked={consent}
            disabled={pending}
            onChange={(event) => setConsent(event.currentTarget.checked)}
          />
          <span>
            我是已通过正式核验的监护人，已阅读并明确同意依照上述说明处理本次未成年人招募申请所必要的个人信息。
          </span>
        </label>
      </div>
      {error && (
        <p className="join-form-error" role="alert">
          {error}
        </p>
      )}
      <div className="join-actions">
        <Button
          type="submit"
          className="join-button"
          disabled={pending || !consent}
        >
          {pending ? "正在核验…" : "确认监护同意并核验"}
        </Button>
        <Button
          type="button"
          variant="outline"
          disabled={pending}
          onClick={onCancel}
        >
          返回办理方式选择
        </Button>
        <Button asChild variant="unstyled" className="join-inline">
          <a href="#join-contacts">查看正式咨询方式</a>
        </Button>
      </div>
    </form>
  );
}

/** A verified guardian may withdraw consent even when intake is closed. */
export function RecruitmentGuardianWithdrawal({
  onRevoked,
}: {
  onRevoked: (result: RevokedRecruitmentGuardian) => void;
}) {
  const [grantId, setGrantId] = useState("");
  const [token, setToken] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<RevokedRecruitmentGuardian | null>(null);
  const active = useRef<AbortController | null>(null);
  useEffect(() => () => active.current?.abort(), []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (active.current || result || !confirmed) return;
    const id = grantId.trim();
    const credential = token.trim();
    if (!grantPattern.test(id) || !secretPattern.test(credential)) {
      setError("请提供原监护确认编号和确认凭据。");
      return;
    }
    const controller = new AbortController();
    active.current = controller;
    setPending(true);
    setError("");
    try {
      const revoked = await revokeRecruitmentGuardian(
        id,
        credential,
        controller.signal,
      );
      if (controller.signal.aborted) return;
      if (revoked.grant_id !== id) throw new Error("Invalid receipt");
      setGrantId("");
      setToken("");
      setConfirmed(false);
      setResult(revoked);
      onRevoked(revoked);
    } catch {
      if (!controller.signal.aborted)
        setError("无法确认监护同意撤回，请核对原凭据或通过正式咨询渠道办理。");
    } finally {
      if (active.current === controller) {
        active.current = null;
        setPending(false);
      }
    }
  }

  return (
    <details className="join-withdrawal" id="join-guardian-withdrawal">
      <summary>监护人撤回同意</summary>
      <p>
        经核验的监护人可使用原监护确认编号及确认凭据撤回同意，包括停止尚未提交的申请，或撤回已受理的申请。招募未开放时也可办理。
      </p>
      {result ? (
        <div role="status">
          <p>
            监护同意已撤回。
            {result.application_withdrawn
              ? "关联申请已撤回。"
              : "该凭据不能再用于提交申请。"}
          </p>
          {result.external_copy_requires_cleanup && (
            <p>
              先前投递或投递状态尚不明确的通知副本需另行处置，请通过正式咨询渠道办理。
            </p>
          )}
        </div>
      ) : (
        <form className="join-form" onSubmit={submit} aria-busy={pending}>
          <div className="join-fields">
            <div className="join-field">
              <label htmlFor="guardian-withdraw-grant-id">原监护确认编号</label>
              <Input
                id="guardian-withdraw-grant-id"
                value={grantId}
                required
                maxLength={39}
                autoComplete="off"
                disabled={pending}
                onChange={(event) => setGrantId(event.currentTarget.value)}
              />
            </div>
            <div className="join-field">
              <label htmlFor="guardian-withdraw-token">原监护确认凭据</label>
              <Input
                id="guardian-withdraw-token"
                value={token}
                type="password"
                required
                maxLength={64}
                autoComplete="off"
                disabled={pending}
                onChange={(event) => setToken(event.currentTarget.value)}
              />
            </div>
          </div>
          <label className="join-consent">
            <Checkbox
              checked={confirmed}
              disabled={pending}
              onChange={(event) => setConfirmed(event.currentTarget.checked)}
            />
            <span>我确认撤回监护同意，并停止此凭据的后续申请流程。</span>
          </label>
          {error && (
            <p role="alert" className="join-form-error">
              {error}
            </p>
          )}
          <Button
            type="submit"
            variant="outline"
            disabled={pending || !confirmed}
          >
            {pending ? "正在撤回…" : "确认撤回监护同意"}
          </Button>
        </form>
      )}
    </details>
  );
}
