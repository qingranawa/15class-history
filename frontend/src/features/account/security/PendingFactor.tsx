import { useEffect, useRef, useState, type FormEvent } from "react";
import {
  ArrowLeft,
  Check,
  KeyRound,
  ShieldCheck,
  Smartphone,
} from "lucide-react";
import { createApiClient } from "@/api/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/controls";
import qrcode from "qrcode-generator";
import { z } from "zod/mini";
import {
  methodLabel,
  outcomeSchema,
  json,
  type AuthOutcome,
  type PendingOutcome,
  transactionSchema,
} from "./auth-ui-contract";
const guest = createApiClient();
export default function PendingFactor({
  challenge,
  headingId,
  onComplete,
  onCancel,
}: {
  challenge: PendingOutcome;
  headingId: string;
  onComplete: (response: AuthOutcome) => Promise<void>;
  onCancel: () => void;
}) {
  const methods = challenge.methods.filter((value) =>
    ["totp", "recovery", "recovery_code"].includes(value),
  );
  const [method, setMethod] = useState(
    methods.includes("totp") ? "totp" : (methods[0] ?? ""),
  );
  const [otp, setOtp] = useState("");
  const [otpFocus, setOtpFocus] = useState(false);
  const [otpCursor, setOtpCursor] = useState(0);
  const otpInput = useRef<HTMLInputElement>(null);
  const recoveryMethod = methods.find(
    (item) => item === "recovery" || item === "recovery_code",
  );
  function switchMethod(next: string) {
    setMethod(next);
    setOtp("");
    setOtpCursor(0);
    setError("");
  }
  const operation = useRef<AbortController | null>(null);
  const nativeCancel = useRef<(() => void) | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    (otpInput.current ?? heading.current)?.focus();
  }, [method]);
  useEffect(
    () => () => {
      operation.current?.abort();
      nativeCancel.current?.();
    },
    [],
  );
  const [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [expired, setExpired] = useState(false),
    [staffEnrolled, setStaffEnrolled] = useState(false);
  const [recoverySetup, setRecoverySetup] = useState<{
    transactionId: string;
    otpAuthUri: string;
    manualKey: string;
    expiresAt: number;
  } | null>(null);
  const [recoveryCodes, setRecoveryCodes] = useState<string[] | null>(null);
  useEffect(() => {
    const deadline = recoverySetup?.expiresAt ?? challenge.expiresAt;
    setExpired(deadline * 1000 <= Date.now());
    if (deadline * 1000 <= Date.now()) return;
    const timer = window.setTimeout(
      () => setExpired(true),
      deadline * 1000 - Date.now(),
    );
    return () => window.clearTimeout(timer);
  }, [challenge.expiresAt, recoverySetup?.expiresAt]);
  function cancel() {
    operation.current?.abort();
    nativeCancel.current?.();
    onCancel();
  }
  async function run(action: (signal: AbortSignal) => Promise<void>) {
    if (operation.current || expired) return;
    const controller = new AbortController();
    operation.current = controller;
    setBusy(true);
    setError("");
    try {
      await action(controller.signal);
    } catch (error) {
      if (!controller.signal.aborted) {
        const status = (error as { status?: number }).status;
        const { name, code } = error as { name?: string; code?: string };
        setError(
          name === "NotAllowedError" || code === "ERROR_CEREMONY_ABORTED"
            ? "已取消设备确认。你可以重试或返回登录。"
            : status === 429
              ? "尝试过多，请稍候再试。"
              : "验证未完成。请核对最新验证码或设备状态后重试。",
        );
        otpInput.current?.focus();
      }
    } finally {
      if (operation.current === controller) {
        operation.current = null;
        nativeCancel.current = null;
        if (!controller.signal.aborted) setBusy(false);
      }
    }
  }
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const code = String(new FormData(form).get("code") ?? "").trim();
    form.reset();
    setOtp("");
    await run(async (signal) => {
      const path =
        method === "totp"
          ? "/api/auth/mfa/totp/verify"
          : "/api/auth/mfa/recovery/verify";
      const result = await guest.request(
        path,
        outcomeSchema,
        json({ transactionId: challenge.transactionId, code }, signal),
      );
      if (!signal.aborted) await onComplete(result);
    });
  }
  async function beginRecovery() {
    await run(async (signal) => {
      const next = await guest.request(
        "/api/auth/mfa/totp/setup",
        z.extend(transactionSchema, {
          otpAuthUri: z.string(),
          manualKey: z.string(),
        }),
        json({ transactionId: challenge.transactionId }, signal),
      );
      if (!signal.aborted) setRecoverySetup(next);
    });
  }
  async function finishRecovery(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!recoverySetup) return;
    const form = event.currentTarget,
      code = String(new FormData(form).get("code") ?? "").trim();
    form.reset();
    await run(async (signal) => {
      const data = await guest.request(
        "/api/auth/mfa/totp/enable",
        z.object({
          ok: z.literal(true),
          recoveryCodes: z.array(z.string()),
          reloginRequired: z.literal(true),
        }),
        json(
          { transactionId: recoverySetup.transactionId, code, recovery: true },
          signal,
        ),
      );
      if (!signal.aborted) {
        setRecoverySetup(null);
        setRecoveryCodes(data.recoveryCodes);
      }
    });
  }
  async function registerStaff(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const name = String(
      new FormData(event.currentTarget).get("name") ?? "",
    ).trim();
    if (!name) return;
    await run(async (signal) => {
      const sdk = await import("@simplewebauthn/browser");
      const tx = await guest.request(
        "/api/auth/passkeys/register/options",
        z.extend(transactionSchema, { options: z.unknown() }),
        json(
          { name, enrollmentTransactionId: challenge.transactionId },
          signal,
        ),
      );
      if (signal.aborted) return;
      nativeCancel.current = () => sdk.WebAuthnAbortService.cancelCeremony();
      const response = await sdk.startRegistration({
        optionsJSON: tx.options as Parameters<
          typeof sdk.startRegistration
        >[0]["optionsJSON"],
      });
      if (signal.aborted) return;
      await guest.request(
        "/api/auth/passkeys/register/verify",
        z.object({
          ok: z.literal(true),
          item: z.object({ id: z.string(), name: z.string() }),
        }),
        json(
          {
            transactionId: tx.transactionId,
            response,
            enrollmentTransactionId: challenge.transactionId,
          },
          signal,
        ),
      );
      if (!signal.aborted) setStaffEnrolled(true);
    });
  }
  function title(icon: React.ReactNode, text: string, detail: string) {
    return (
      <div className="auth-stage-heading">
        <div className="auth-stage-progress">
          <span>
            <Check size={14} aria-hidden="true" />{" "}
            {challenge.status === "requires_factor"
              ? "账户密码已验证"
              : "第一阶段已通过"}
          </span>
          {challenge.status === "requires_factor" && (
            <span className="auth-stage-step">步骤 2 / 2</span>
          )}
        </div>
        <div className="auth-stage-icon">{icon}</div>
        <h2 id={headingId} ref={heading} tabIndex={-1}>
          {text}
        </h2>
        <p id={`${headingId}-description`} className="account-secondary">
          {detail}
        </p>
      </div>
    );
  }
  function back(label = "返回登录") {
    return (
      <div className="auth-stage-return">
        <Button
          type="button"
          variant="ghost"
          className="auth-stage-back"
          disabled={busy}
          onClick={cancel}
        >
          <ArrowLeft size={16} aria-hidden="true" />
          {label}
        </Button>
      </div>
    );
  }
  const codeSupported =
    method === "totp" || method === "recovery" || method === "recovery_code";
  if (
    challenge.status === "requires_enrollment" &&
    challenge.methods.includes("passkey")
  ) {
    const supported =
      typeof window.PublicKeyCredential !== "undefined" &&
      window.isSecureContext;
    return (
      <section className="auth-method-panel" aria-label="受限安全凭据登记">
        {title(
          <KeyRound size={23} aria-hidden="true" />,
          "首次登记通行密钥",
          "第一步已通过。管理账户仍需登记安全凭据，完成后须重新登录。",
        )}
        {staffEnrolled ? (
          <>
            <p role="status">
              通行密钥已登记。请返回登录并使用新通行密钥完成一次独立认证。
            </p>
            <Button className="login-submit" onClick={cancel}>
              返回登录
            </Button>
          </>
        ) : expired ? (
          <p role="alert">本次登记已过期，请重新登录。</p>
        ) : !supported ? (
          <p role="alert">
            当前浏览器无法使用通行密钥，请使用支持 WebAuthn 的浏览器。
          </p>
        ) : (
          <form
            className="account-form"
            onSubmit={(event) => void registerStaff(event)}
          >
            <label>
              通行密钥名称
              <Input
                name="name"
                placeholder="例如，我的手机"
                maxLength={64}
                required
              />
            </label>
            <Button type="submit" className="login-submit" disabled={busy}>
              {busy ? "正在等待设备确认…" : "开始登记通行密钥"}
            </Button>
          </form>
        )}
        {error && (
          <p role="alert" className="account-notice">
            {error}
          </p>
        )}
        {!staffEnrolled && back("取消并返回登录")}
      </section>
    );
  }
  if (
    challenge.status === "requires_enrollment" &&
    challenge.methods.includes("totp")
  ) {
    let qrUrl: string | undefined;
    if (recoverySetup) {
      const qr = qrcode(0, "M");
      qr.addData(recoverySetup.otpAuthUri);
      qr.make();
      qrUrl = qr.createDataURL(4, 4);
    }
    return (
      <section className="auth-method-panel" aria-label="重新绑定动态验证码">
        {title(
          <Smartphone size={23} aria-hidden="true" />,
          recoveryCodes
            ? "恢复完成"
            : recoverySetup
              ? "验证新的动态验证码"
              : "重新绑定动态验证码",
          "已通过恢复确认。完成安全凭据恢复后，仍需重新登录。",
        )}
        {recoveryCodes ? (
          <>
            <p>恢复已完成。请安全保存一次性恢复代码。</p>
            <ul className="security-code">
              {recoveryCodes.map((code, index) => (
                <li key={index}>{code}</li>
              ))}
            </ul>
            <Button className="login-submit" onClick={cancel}>
              已保存，重新登录
            </Button>
          </>
        ) : expired ? (
          <p role="alert">验证已过期，请重新开始。</p>
        ) : recoverySetup ? (
          <form
            className="account-form"
            onSubmit={(event) => void finishRecovery(event)}
          >
            {qrUrl && (
              <img
                src={qrUrl}
                width={192}
                height={192}
                alt="动态验证码绑定二维码"
              />
            )}
            <p>
              或手动输入密钥：
              <span className="security-code">{recoverySetup.manualKey}</span>
            </p>
            <label>
              动态验证码
              <Input
                name="code"
                autoComplete="one-time-code"
                inputMode="numeric"
                required
              />
            </label>
            <Button type="submit" disabled={busy} className="login-submit">
              确认绑定
            </Button>
          </form>
        ) : (
          <Button
            type="button"
            className="login-submit"
            disabled={busy}
            onClick={() => void beginRecovery()}
          >
            开始重新绑定
          </Button>
        )}
        {error && <p role="alert">{error}</p>}
        {!recoveryCodes && back("取消并返回登录")}
      </section>
    );
  }
  return (
    <section className="auth-method-panel" aria-label="继续身份验证">
      {title(
        <ShieldCheck size={23} aria-hidden="true" />,
        challenge.status === "requires_enrollment"
          ? "登记安全凭据"
          : method === "totp"
            ? "两步验证"
            : method === "recovery" || method === "recovery_code"
              ? "使用恢复代码"
              : "继续身份验证",
        method === "totp"
          ? "打开您的身份验证应用，输入当前显示的 6 位动态验证码。"
          : method === "recovery" || method === "recovery_code"
            ? "请输入一个尚未使用的恢复代码，完成安全恢复验证。"
            : "完成剩余安全验证后，才能进入账户。",
      )}
      {expired ? (
        <p role="alert">本次验证已过期。请返回并重新登录。</p>
      ) : (
        <>
          {challenge.status === "requires_factor" && codeSupported ? (
            <form
              className="account-form"
              onSubmit={(event) => void submit(event)}
            >
              <label>
                {methodLabel(method)}
                {method === "totp" ? (
                  <div className="auth-otp-field">
                    <Input
                      className="auth-otp-input"
                      ref={otpInput}
                      name="code"
                      aria-label="动态验证码"
                      aria-describedby={`${headingId}-description`}
                      value={otp}
                      onChange={(event) => {
                        const next = event.currentTarget.value
                          .replace(/[^0-9]/g, "")
                          .slice(0, 6);
                        setOtp(next);
                        setOtpCursor(
                          Math.min(
                            event.currentTarget.selectionStart ?? next.length,
                            next.length,
                          ),
                        );
                      }}
                      onSelect={(event) =>
                        setOtpCursor(
                          event.currentTarget.selectionStart ?? otp.length,
                        )
                      }
                      onFocus={() => setOtpFocus(true)}
                      onBlur={() => setOtpFocus(false)}
                      autoComplete="one-time-code"
                      inputMode="numeric"
                      pattern="[0-9]{6}"
                      autoCapitalize="none"
                      spellCheck={false}
                      required
                    />
                    <div className="auth-otp-slots" aria-hidden="true">
                      {Array.from({ length: 6 }, (_, index) => (
                        <span
                          key={index}
                          data-active={
                            otpFocus && index === Math.min(otpCursor, 5)
                          }
                          data-filled={!!otp[index]}
                        >
                          {otp[index] ?? "•"}
                        </span>
                      ))}
                    </div>
                  </div>
                ) : (
                  <Input
                    name="code"
                    placeholder="输入一次性恢复代码"
                    autoComplete="one-time-code"
                    inputMode="text"
                    autoCapitalize="none"
                    spellCheck={false}
                    required
                  />
                )}
              </label>
              <Button
                type="submit"
                className="login-submit"
                disabled={busy || (method === "totp" && otp.length !== 6)}
              >
                {busy
                  ? "正在验证…"
                  : method === "totp"
                    ? "验证并登录"
                    : "验证并继续"}
                {!busy && <span aria-hidden="true">→</span>}
              </Button>
            </form>
          ) : (
            <p className="account-secondary">
              请使用已支持的其他方式，或联系委员会取得帮助。
            </p>
          )}
        </>
      )}
      {!expired && method === "totp" && recoveryMethod && (
        <Button
          type="button"
          variant="ghost"
          className="auth-stage-switch"
          disabled={busy}
          onClick={() => switchMethod(recoveryMethod)}
        >
          无法获取验证码？使用恢复代码
        </Button>
      )}
      {!expired && method !== "totp" && methods.includes("totp") && (
        <Button
          type="button"
          variant="ghost"
          className="auth-stage-switch"
          disabled={busy}
          onClick={() => switchMethod("totp")}
        >
          返回动态验证码
        </Button>
      )}
      {error && (
        <p className="account-notice" role="alert">
          {error}
        </p>
      )}
      {back()}
    </section>
  );
}
