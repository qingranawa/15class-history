import {
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type ComponentType,
} from "react";
import { z } from "zod/mini";
import type { ApiClient, RecentProofPurpose } from "@/api/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/controls";
import type { ConfirmationMethod } from "./sensitive-operation";

import { PasswordInput } from "@/components/ui/password-input";
import {
  json,
  okSchema,
  pendingSchema,
  transactionSchema,
} from "@/features/account/security/auth-ui-contract";

// Only an actual server response can complete this confirmation. Callers that
// own publication decisions keep their separate explicit submit step.
const methodsSchema = z.extend(transactionSchema, {
  methods: z.array(z.string()),
});
export type ReauthProps = {
  purpose: RecentProofPurpose;
  confirmed: () => void;
  cancel: () => void;
};
export default function RecentAuthenticationForm({
  purpose,
  confirmed,
  cancel,
  read,
  label,
  description,
  failureNotice,
  requiredMethod = "preferred",
  MethodChoices,
}: ReauthProps & {
  read: ApiClient["request"];
  label: string;
  description: string;
  failureNotice: string;
  requiredMethod?: ConfirmationMethod;
  MethodChoices?: ComponentType<{
    methods: readonly string[];
    selected: "passkey" | "password" | null;
    disabled: boolean;
    onSelect: (method: "passkey" | "password") => void;
  }>;
}) {
  const [transaction, setTransaction] = useState<z.infer<
    typeof methodsSchema
  > | null>(null);
  const [second, setSecond] = useState(false);
  const [preferPassword, setPreferPassword] = useState(false);
  const autoStart = Boolean(MethodChoices);
  const [busy, setBusy] = useState(autoStart);
  const [notice, setNotice] = useState("");
  const operation = useRef<AbortController | null>(null);
  const startedPurpose = useRef<RecentProofPurpose | null>(null);
  const beginAutomatically = useRef<() => void>(() => {});
  beginAutomatically.current = () => void perform("", true);
  useEffect(() => {
    let disposed = false;
    if (autoStart) {
      // Defer only the challenge request. StrictMode's effect replay cancels the
      // first queued callback; no authenticator or business action runs here.
      queueMicrotask(() => {
        if (!disposed && startedPurpose.current !== purpose)
          beginAutomatically.current();
      });
    }
    return () => {
      disposed = true;
      operation.current?.abort();
      operation.current = null;
    };
  }, [autoStart, purpose]);
  const methods = transaction?.methods || [];
  const passkey = methods.includes("passkey") && requiredMethod !== "password";
  const password = methods.includes("password") && requiredMethod !== "passkey";
  const method = second
    ? "totp"
    : passkey && (!preferPassword || !password)
      ? "passkey"
      : password
        ? "password"
        : null;
  function run(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (operation.current) return;
    const form = event.currentTarget;
    const proof = String(new FormData(form).get("proof") ?? "");
    form.reset();
    void perform(proof);
  }
  async function perform(proof: string, startOnly = false) {
    if (
      operation.current ||
      ![
        "publication",
        "permission_change",
        "data_delete",
        "mcp_authorization",
        "credential_change",
        "account_metadata",
      ].includes(purpose)
    )
      return;
    const controller = new AbortController();
    operation.current = controller;
    setBusy(true);
    setNotice("");
    const signal = controller.signal;
    const request = (body: unknown) => ({
      ...json(body, signal),
      recentProofPurpose: purpose,
    });
    try {
      if (startOnly || !transaction) {
        startedPurpose.current = purpose;
        if (startOnly) {
          setTransaction(null);
          setSecond(false);
        }
        const next = await read(
          "/api/auth/reauth/start",
          methodsSchema,
          json({ purpose }, signal),
        );
        if (!signal.aborted) setTransaction(next);
        return;
      }
      if (transaction.expiresAt * 1000 <= Date.now())
        throw new Error("expired");
      if (method === "totp")
        await read(
          "/api/auth/mfa/totp/verify",
          okSchema,
          request({ transactionId: transaction.transactionId, code: proof }),
        );
      else if (method === "passkey") {
        const tx = await read(
          "/api/auth/passkeys/reauth/options",
          z.extend(transactionSchema, { options: z.unknown() }),
          request({
            purpose,
            transactionId: transaction.transactionId,
          }),
        );
        const sdk = await import("@simplewebauthn/browser");
        if (signal.aborted) return;
        const abort = () => sdk.WebAuthnAbortService.cancelCeremony();
        signal.addEventListener("abort", abort, { once: true });
        try {
          const response = await sdk.startAuthentication({
            optionsJSON: tx.options as Parameters<
              typeof sdk.startAuthentication
            >[0]["optionsJSON"],
          });
          if (signal.aborted) return;
          await read(
            "/api/auth/passkeys/reauth/verify",
            okSchema,
            request({ transactionId: tx.transactionId, response }),
          );
        } finally {
          signal.removeEventListener("abort", abort);
        }
      } else if (method === "password") {
        const result = await read(
          "/api/auth/reauth/verify",
          z.union([okSchema, pendingSchema]),
          request({ transactionId: transaction.transactionId, method, proof }),
        );
        if ("status" in result) {
          if (
            result.status !== "requires_factor" ||
            !result.methods.includes("totp")
          )
            throw new Error("unsupported");
          if (!signal.aborted) {
            setTransaction(result);
            setSecond(true);
          }
          return;
        }
      } else throw new Error("unsupported");
      if (!signal.aborted) confirmed();
    } catch {
      if (!signal.aborted) {
        setTransaction(null);
        setSecond(false);
        setNotice(failureNotice);
      }
    } finally {
      if (operation.current === controller) operation.current = null;
      if (!signal.aborted) setBusy(false);
    }
  }
  const submitButton = (
    <Button
      className={MethodChoices ? "security-confirmation-submit" : undefined}
      type="submit"
      disabled={busy || (!!transaction && !method)}
    >
      {busy
        ? autoStart && !transaction
          ? "正在获取验证方式…"
          : "正在确认…"
        : !transaction
          ? autoStart
            ? "重试获取验证方式"
            : "发起身份确认"
          : MethodChoices
            ? "继续验证"
            : "确认身份"}
      {MethodChoices && transaction && !busy && (
        <span className="security-confirmation-arrow" aria-hidden="true" />
      )}
    </Button>
  );
  const cancelButton = (
    <Button
      type="button"
      variant={MethodChoices ? "ghost" : "outline"}
      aria-label={MethodChoices ? "取消身份确认" : undefined}
      onClick={() => {
        operation.current?.abort();
        cancel();
      }}
    >
      {MethodChoices ? "取消" : "取消身份确认"}
    </Button>
  );
  return (
    <form
      className={
        MethodChoices
          ? "editorial-form__section security-confirmation-form"
          : "editorial-form__section"
      }
      data-dirty-ignore
      onSubmit={run}
      aria-label={label}
    >
      <p>{description}</p>
      {!second &&
        (MethodChoices
          ? (passkey || password) && (
              <MethodChoices
                methods={methods.filter(
                  (value) =>
                    (value === "passkey" && passkey) ||
                    (value === "password" && password),
                )}
                selected={
                  method === "passkey" || method === "password" ? method : null
                }
                disabled={busy}
                onSelect={(value) => setPreferPassword(value === "password")}
              />
            )
          : passkey &&
            password && (
              <Button
                type="button"
                variant="ghost"
                disabled={busy}
                onClick={() => setPreferPassword(!preferPassword)}
              >
                {preferPassword ? "用通行密钥" : "改用密码"}
              </Button>
            ))}

      {transaction && method === "password" && (
        <label>
          当前密码{" "}
          <PasswordInput
            name="proof"
            autoComplete="current-password"
            required
          />
        </label>
      )}
      {transaction && method === "totp" && (
        <label>
          动态验证码{" "}
          <Input
            name="proof"
            autoComplete="one-time-code"
            inputMode="numeric"
            required
          />
        </label>
      )}
      {transaction && method === "passkey" && !MethodChoices && (
        <p>用已登记通行密钥确认。</p>
      )}
      {transaction && !method && <p role="alert">当前没有可用的认证方式。</p>}
      {notice && <p role="alert">{notice}</p>}
      {MethodChoices && (
        <p className="security-confirmation-note">
          身份验证本身不会更改您的安全设置。
        </p>
      )}
      {MethodChoices ? (
        <div className="security-confirmation-actions">
          {cancelButton}
          {submitButton}
        </div>
      ) : (
        <>
          {submitButton}
          {cancelButton}
        </>
      )}
    </form>
  );
}
