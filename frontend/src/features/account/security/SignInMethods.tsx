import { useEffect, useRef, useState, type FormEvent } from "react";
import { createApiClient } from "@/api/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/controls";
import { PasswordInput } from "@/components/ui/password-input";
import { LoadingState } from "@/components/ui/states";
import { KeyRound, Mail } from "lucide-react";
import { z } from "zod";
import {
  capabilitiesSchema,
  transactionSchema,
  outcomeSchema,
  okSchema,
  json,
  providers,
  type Capabilities,
  type AuthOutcome,
} from "./auth-ui-contract";
const guest = createApiClient();
type Mode = "email" | "recovery";
export function useAuthCapabilities() {
  const [value, setValue] = useState<Capabilities | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    void guest
      .request("/api/auth/capabilities", capabilitiesSchema, {
        signal: controller.signal,
      })
      .then(setValue, () => undefined);
    return () => controller.abort();
  }, []);
  return value;
}
export default function SignInMethods({
  capabilities,
  onOutcome,
  onMode,
  active,
  mode,
  admin,
  username,
}: {
  capabilities: Capabilities | null;
  onOutcome: (outcome: AuthOutcome) => Promise<void>;
  onMode: (mode: Mode | null) => void;
  active: boolean;
  mode: Mode | null;
  admin: boolean;
  username: () => string;
}) {
  const [transaction, setTransaction] = useState<z.infer<
    typeof transactionSchema
  > | null>(null);
  const [email, setEmail] = useState(""),
    [pending, setPending] = useState(false),
    [notice, setNotice] = useState(""),
    [turnstileToken, setTurnstileToken] = useState(""),
    [widgetVersion, setWidgetVersion] = useState(0),
    [resetProof, setResetProof] = useState<string | null>(null),
    [seconds, setSeconds] = useState(0);
  const operation = useRef<AbortController | null>(null),
    onOutcomeRef = useRef(onOutcome);
  onOutcomeRef.current = onOutcome;
  useEffect(() => () => operation.current?.abort(), []);
  useEffect(() => {
    if (!active) operation.current?.abort();
  }, [active]);
  useEffect(() => {
    if (
      !active ||
      mode ||
      !capabilities?.passkey ||
      !window.isSecureContext ||
      typeof window.PublicKeyCredential === "undefined"
    )
      return;
    const controller = new AbortController();
    let cancel: (() => void) | undefined;
    void (async () => {
      try {
        const sdk = await import("@simplewebauthn/browser");
        if (
          controller.signal.aborted ||
          !(await sdk.browserSupportsWebAuthnAutofill())
        )
          return;
        const challenge = await guest.request(
          "/api/auth/passkeys/login/options",
          transactionSchema.extend({ options: z.unknown() }),
          json({}, controller.signal),
        );
        if (controller.signal.aborted || operation.current) return;
        cancel = () => sdk.WebAuthnAbortService.cancelCeremony();
        const response = await sdk.startAuthentication({
          optionsJSON: challenge.options as Parameters<
            typeof sdk.startAuthentication
          >[0]["optionsJSON"],
          useBrowserAutofill: true,
        });
        if (controller.signal.aborted || operation.current) return;
        const outcome = await guest.request(
          "/api/auth/passkeys/login/verify",
          outcomeSchema,
          json(
            { transactionId: challenge.transactionId, response },
            controller.signal,
          ),
        );
        if (!controller.signal.aborted && !operation.current)
          await onOutcomeRef.current(outcome);
      } catch {
        /* Native dismissal is normal. */
      }
    })();
    return () => {
      controller.abort();
      cancel?.();
    };
  }, [active, mode, capabilities?.passkey]);
  useEffect(() => {
    if (!seconds) return;
    const timer = window.setTimeout(
      () => setSeconds((value) => Math.max(0, value - 1)),
      1000,
    );
    return () => window.clearTimeout(timer);
  }, [seconds]);
  function reset(next: Mode | null) {
    operation.current?.abort();
    operation.current = null;
    setTransaction(null);
    setResetProof(null);
    setEmail("");
    setNotice("");
    setTurnstileToken("");
    setSeconds(0);
    setPending(false);
    onMode(next);
  }
  async function run(action: (signal: AbortSignal) => Promise<void>) {
    if (operation.current) return;
    const controller = new AbortController();
    operation.current = controller;
    setPending(true);
    setNotice("");
    try {
      await action(controller.signal);
    } catch {
      if (!controller.signal.aborted)
        setNotice("暂时无法完成验证，请检查输入或稍后重试。");
    } finally {
      if (operation.current === controller) {
        operation.current = null;
        setPending(false);
      }
    }
  }
  if (!capabilities) return null;
  const passkeyAvailable =
    capabilities.passkey &&
    typeof window.PublicKeyCredential !== "undefined" &&
    window.isSecureContext;
  async function passkey() {
    await run(async (signal) => {
      const challenge = await guest.request(
        "/api/auth/passkeys/login/options",
        transactionSchema.extend({ options: z.unknown() }),
        json(username() ? { username: username() } : {}, signal),
      );
      const { startAuthentication } = await import("@simplewebauthn/browser");
      if (signal.aborted) return;
      const response = await startAuthentication({
        optionsJSON: challenge.options as Parameters<
          typeof startAuthentication
        >[0]["optionsJSON"],
      });
      if (signal.aborted) return;
      await onOutcome(
        await guest.request(
          "/api/auth/passkeys/login/verify",
          outcomeSchema,
          json({ transactionId: challenge.transactionId, response }, signal),
        ),
      );
    });
  }
  async function send(event?: FormEvent<HTMLFormElement>) {
    event?.preventDefault();
    if (seconds > 0) return;
    await run(async (signal) => {
      const next = await guest.request(
        "/api/auth/email/send",
        transactionSchema.extend({ ok: z.literal(true) }),
        json(
          {
            purpose: mode === "recovery" ? "reset_password" : "sign_in",
            email,
            ...(turnstileToken ? { turnstileToken } : {}),
          },
          signal,
        ),
      );
      if (signal.aborted) return;
      setTransaction(next);
      setTurnstileToken("");
      setWidgetVersion((value) => value + 1);
      setSeconds(60);
    });
  }
  async function verify(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!transaction) return;
    const form = event.currentTarget,
      code = String(new FormData(form).get("code") ?? "").trim();
    form.reset();
    await run(async (signal) => {
      if (mode === "recovery") {
        const result = await guest.request(
          "/api/auth/email/verify",
          z.union([
            outcomeSchema,
            transactionSchema.extend({ ok: z.literal(true) }),
          ]),
          json({ transactionId: transaction.transactionId, code }, signal),
        );
        if ("status" in result) await onOutcome(result);
        else setResetProof(result.transactionId);
      } else
        await onOutcome(
          await guest.request(
            "/api/auth/email/verify",
            outcomeSchema,
            json({ transactionId: transaction.transactionId, code }, signal),
          ),
        );
    });
  }
  async function resetPassword(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!resetProof || capabilities?.passwordWriteEnabled === false) return;
    const form = event.currentTarget,
      data = new FormData(form),
      password = String(data.get("newPassword") ?? ""),
      confirmation = String(data.get("confirmation") ?? "");
    form.reset();
    if (password !== confirmation) {
      setNotice("两次输入的密码不一致。");
      return;
    }
    await run(async (signal) => {
      await guest.request(
        "/api/auth/email/password-reset",
        okSchema,
        json({ transactionId: resetProof, newPassword: password }, signal),
      );
      reset(null);
      setNotice("密码已修改，请重新登录。");
    });
  }
  const human = capabilities.turnstile.enabled;
  if (mode)
    return (
      <div className="auth-method-panel">
        <h2>{mode === "email" ? "邮箱验证码登录" : "账户恢复"}</h2>
        {resetProof ? (
          <form
            className="account-form"
            onSubmit={(event) => void resetPassword(event)}
          >
            <label>
              新密码
              <PasswordInput
                name="newPassword"
                autoComplete="new-password"
                minLength={capabilities.passwordMinLength ?? 15}
                required
              />
            </label>
            <label>
              确认新密码
              <PasswordInput
                name="confirmation"
                autoComplete="new-password"
                minLength={capabilities.passwordMinLength ?? 15}
                required
              />
            </label>
            <Button type="submit" disabled={pending} className="login-submit">
              重置密码
            </Button>
          </form>
        ) : !transaction ? (
          <form className="account-form" onSubmit={(event) => void send(event)}>
            <label>
              邮箱地址
              <Input
                type="email"
                name="email"
                autoComplete="email"
                value={email}
                onChange={(event) => setEmail(event.currentTarget.value)}
                required
              />
            </label>
            {human && (
              <Turnstile
                key={widgetVersion}
                siteKey={capabilities.turnstile.siteKey}
                action="auth_email_send"
                onToken={setTurnstileToken}
              />
            )}
            <Button
              type="submit"
              disabled={pending || (human && !turnstileToken)}
              className="login-submit"
            >
              发送验证码
            </Button>
          </form>
        ) : (
          <form
            className="account-form"
            onSubmit={(event) => void verify(event)}
          >
            <p className="account-secondary">
              若该邮箱符合验证条件，将收到验证码。请检查邮箱。
            </p>
            <label>
              验证码
              <Input
                name="code"
                autoComplete="one-time-code"
                inputMode="numeric"
                maxLength={8}
                required
              />
            </label>
            <Button type="submit" disabled={pending} className="login-submit">
              验证
            </Button>
            {human && (
              <Turnstile
                key={widgetVersion}
                siteKey={capabilities.turnstile.siteKey}
                action="auth_email_send"
                onToken={setTurnstileToken}
              />
            )}
            <Button
              type="button"
              variant="ghost"
              disabled={pending || seconds > 0 || (human && !turnstileToken)}
              onClick={() => void send()}
            >
              {seconds ? seconds + " 秒后重发" : "重新发送"}
            </Button>
          </form>
        )}
        <Button type="button" variant="ghost" onClick={() => reset(null)}>
          返回密码登录
        </Button>
        {pending && <LoadingState label="正在处理" />}
        {notice && (
          <p role="alert" className="account-notice">
            {notice}
          </p>
        )}
      </div>
    );
  if (!active) return null;
  return (
    <div className="auth-methods">
      {passkeyAvailable && (
        <Button
          variant="outline"
          type="button"
          disabled={pending}
          onClick={() => void passkey()}
        >
          <KeyRound size={17} aria-hidden="true" />
          使用通行密钥登录
        </Button>
      )}
      {capabilities.emailOtp && !admin && (
        <Button
          variant="outline"
          type="button"
          disabled={pending}
          onClick={() => reset("email")}
        >
          <Mail size={17} aria-hidden="true" />
          使用邮箱验证码登录
        </Button>
      )}
      {capabilities.emailOtp &&
        capabilities.passwordWriteEnabled !== false &&
        !admin && (
          <Button
            variant="ghost"
            type="button"
            onClick={() => reset("recovery")}
          >
            无法登录？恢复账户
          </Button>
        )}
      {!admin && capabilities.socialProviders.length > 0 && (
        <div className="auth-provider-links" aria-label="第三方登录方式">
          {capabilities.socialProviders.map((provider) => (
            <a
              key={provider}
              className="text-link"
              href={"/api/auth/social/" + provider + "/start?intent=sign_in"}
            >
              使用 {providers[provider]} 登录
            </a>
          ))}
        </div>
      )}
      {notice && (
        <p role="alert" className="account-notice">
          {notice}
        </p>
      )}
    </div>
  );
}
type TurnstileApi = {
  render: (
    element: HTMLElement,
    options: {
      sitekey: string;
      action: string;
      callback: (token: string) => void;
      "expired-callback": () => void;
      "error-callback": () => void;
    },
  ) => string;
  remove: (widgetId: string) => void;
};
export function Turnstile({
  siteKey,
  action,
  onToken,
}: {
  siteKey?: string | undefined;
  action: "auth_login" | "auth_register" | "auth_email_send";
  onToken: (token: string) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [failed, setFailed] = useState(false);
  const [waiting, setWaiting] = useState(true);
  const [retry, setRetry] = useState(0);
  const host = window as Window & { turnstile?: TurnstileApi };
  useEffect(() => {
    if (!siteKey || !ref.current) {
      setFailed(true);
      setWaiting(false);
      return;
    }
    let stopped = false;
    let widget: string | undefined;
    let timer: number | undefined;
    const started = Date.now();
    const mount = () => {
      if (stopped) return;
      if (!host.turnstile) {
        if (Date.now() - started > 15000) {
          setFailed(true);
          setWaiting(false);
          return;
        }
        timer = window.setTimeout(mount, 100);
        return;
      }
      try {
        if (!ref.current) return;
        widget = host.turnstile.render(ref.current, {
          sitekey: siteKey,
          action,
          callback: (value) => {
            if (!stopped) onToken(value);
          },
          "expired-callback": () => {
            if (!stopped) onToken("");
          },
          "error-callback": () => {
            if (!stopped) {
              onToken("");
              setFailed(true);
            }
          },
        });
      } catch {
        setFailed(true);
      }
      setWaiting(false);
    };
    mount();
    return () => {
      stopped = true;
      if (timer !== undefined) window.clearTimeout(timer);
      if (widget !== undefined) host.turnstile?.remove(widget);
    };
  }, [siteKey, action, onToken, retry, host]);
  function retryWidget() {
    if (!host.turnstile) {
      window.location.reload();
      return;
    }
    onToken("");
    setFailed(false);
    setWaiting(true);
    setRetry((value) => value + 1);
  }
  return (
    <>
      {/* React 19 hoists and deduplicates async script resources by URL. No
      direct DOM injection, and the official API is only mounted into this ref. */}
      {siteKey && !host.turnstile && (
        <script
          async
          src="https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit"
        />
      )}
      <div ref={ref} />
      {waiting && !failed && (
        <p role="status" className="account-secondary">
          正在加载人机验证…
        </p>
      )}
      {failed && (
        <div role="alert">
          <p>暂时无法完成人机验证，请检查网络后重试。</p>
          <Button type="button" variant="outline" onClick={retryWidget}>
            {host.turnstile ? "重新验证" : "重新加载页面"}
          </Button>
        </div>
      )}
    </>
  );
}
