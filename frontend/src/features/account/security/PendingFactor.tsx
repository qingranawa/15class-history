import { useEffect, useState, type FormEvent } from "react";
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
  onComplete,
  onCancel,
}: {
  challenge: PendingOutcome;
  onComplete: (response: AuthOutcome) => Promise<void>;
  onCancel: () => void;
}) {
  const [method, setMethod] = useState(challenge.methods[0] ?? "");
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
    const timer = window.setTimeout(
      () => setExpired(true),
      Math.max(0, challenge.expiresAt * 1000 - Date.now()),
    );
    return () => window.clearTimeout(timer);
  }, [challenge.expiresAt]);
  async function run(action: () => Promise<void>) {
    if (busy || expired) return;
    setBusy(true);
    setError("");
    try {
      await action();
    } catch {
      setError("操作未完成，请核对验证码或设备状态，必要时重新登录。");
    } finally {
      setBusy(false);
    }
  }
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const code = String(new FormData(form).get("code") ?? "").trim();
    form.reset();
    await run(async () => {
      const path =
        method === "totp"
          ? "/api/auth/mfa/totp/verify"
          : "/api/auth/mfa/recovery/verify";
      const result = await guest.request(
        path,
        outcomeSchema,
        json({ transactionId: challenge.transactionId, code }),
      );
      await onComplete(result);
    });
  }
  async function beginRecovery() {
    await run(async () =>
      setRecoverySetup(
        await guest.request(
          "/api/auth/mfa/totp/setup",
          z.extend(transactionSchema, {
            otpAuthUri: z.string(),
            manualKey: z.string(),
          }),
          json({ transactionId: challenge.transactionId }),
        ),
      ),
    );
  }
  async function finishRecovery(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!recoverySetup) return;
    const form = event.currentTarget,
      code = String(new FormData(form).get("code") ?? "").trim();
    form.reset();
    await run(async () => {
      const data = await guest.request(
        "/api/auth/mfa/totp/enable",
        z.object({
          ok: z.literal(true),
          recoveryCodes: z.array(z.string()),
          reloginRequired: z.literal(true),
        }),
        json({
          transactionId: recoverySetup.transactionId,
          code,
          recovery: true,
        }),
      );
      setRecoverySetup(null);
      setRecoveryCodes(data.recoveryCodes);
    });
  }
  async function registerStaff(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const name = String(
      new FormData(event.currentTarget).get("name") ?? "",
    ).trim();
    if (!name) return;
    await run(async () => {
      const { startRegistration } = await import("@simplewebauthn/browser");
      const tx = await guest.request(
        "/api/auth/passkeys/register/options",
        z.extend(transactionSchema, { options: z.unknown() }),
        json({ name, enrollmentTransactionId: challenge.transactionId }),
      );
      const response = await startRegistration({
        optionsJSON: tx.options as Parameters<
          typeof startRegistration
        >[0]["optionsJSON"],
      });
      await guest.request(
        "/api/auth/passkeys/register/verify",
        z.object({
          ok: z.literal(true),
          item: z.object({ id: z.string(), name: z.string() }),
        }),
        json({
          transactionId: tx.transactionId,
          response,
          enrollmentTransactionId: challenge.transactionId,
        }),
      );
      setStaffEnrolled(true);
    });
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
        <h2>首次登记通行密钥</h2>
        <p className="account-secondary">
          管理账户需要登记通行密钥。当前尚未获得业务访问权限。
        </p>
        {staffEnrolled ? (
          <>
            <p role="status">
              通行密钥已登记。请返回登录并使用新通行密钥完成一次独立认证。
            </p>
            <Button className="login-submit" onClick={onCancel}>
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
        {!staffEnrolled && (
          <Button
            type="button"
            variant="ghost"
            disabled={busy}
            onClick={onCancel}
          >
            取消并返回登录
          </Button>
        )}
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
        <h2>重新绑定动态验证码</h2>
        <p className="account-secondary">
          当前不是已登录会话。完成安全凭据恢复后，必须重新登录。
        </p>
        {recoveryCodes ? (
          <>
            <p>恢复已完成。请安全保存一次性恢复代码。</p>
            <ul className="security-code">
              {recoveryCodes.map((code, index) => (
                <li key={index}>{code}</li>
              ))}
            </ul>
            <Button onClick={onCancel}>已保存，重新登录</Button>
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
            disabled={busy}
            onClick={() => void beginRecovery()}
          >
            开始重新绑定
          </Button>
        )}
        {error && <p role="alert">{error}</p>}
        {!recoveryCodes && (
          <Button
            variant="ghost"
            type="button"
            disabled={busy}
            onClick={onCancel}
          >
            取消并返回登录
          </Button>
        )}
      </section>
    );
  }
  return (
    <section className="auth-method-panel" aria-label="继续身份验证">
      <h2>
        {challenge.status === "requires_enrollment"
          ? "需要登记安全凭据"
          : "继续身份验证"}
      </h2>
      <p className="account-secondary">
        当前尚未登录。完成所需验证后才能访问账户。
      </p>
      {expired ? (
        <p role="alert">本次验证已过期。请返回并重新登录。</p>
      ) : (
        <>
          {challenge.methods.length > 1 && (
            <div className="auth-methods">
              {challenge.methods.map((item) => (
                <Button
                  variant={item === method ? "default" : "outline"}
                  type="button"
                  key={item}
                  onClick={() => {
                    setMethod(item);
                    setError("");
                  }}
                  disabled={busy}
                  aria-pressed={item === method}
                >
                  {methodLabel(item)}
                </Button>
              ))}
            </div>
          )}
          {challenge.status === "requires_factor" && codeSupported ? (
            <form
              className="account-form"
              onSubmit={(event) => void submit(event)}
            >
              <label>
                {methodLabel(method)}
                <Input
                  name="code"
                  autoComplete="one-time-code"
                  inputMode={method === "totp" ? "numeric" : "text"}
                  required
                />
              </label>
              <Button type="submit" className="login-submit" disabled={busy}>
                {busy ? "正在验证…" : "继续验证"}
              </Button>
            </form>
          ) : (
            <p className="account-secondary">
              请使用已支持的其他方式，或联系委员会取得帮助。
            </p>
          )}
        </>
      )}
      {error && (
        <p className="account-notice" role="alert">
          {error}
        </p>
      )}
      <Button type="button" variant="ghost" disabled={busy} onClick={onCancel}>
        返回登录
      </Button>
    </section>
  );
}
