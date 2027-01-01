import { useEffect, useRef, useState, type FormEvent } from "react";
import { z } from "zod/mini";
import type { ApiClient, RecentProofPurpose } from "@/api/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/controls";
import { PasswordInput } from "@/components/ui/password-input";
import {
  json,
  okSchema,
  pendingSchema,
  transactionSchema,
} from "@/features/account/security/auth-ui-contract";

// Only an actual server response can complete this confirmation. The form which
// owns the publication is separate and must be submitted again by the user.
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
}: ReauthProps & {
  read: ApiClient["request"];
  label: string;
  description: string;
  failureNotice: string;
}) {
  const [transaction, setTransaction] = useState<z.infer<
    typeof methodsSchema
  > | null>(null);
  const [second, setSecond] = useState(false);
  const [preferPassword, setPreferPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const operation = useRef<AbortController | null>(null);
  useEffect(() => () => operation.current?.abort(), []);
  const method = second
    ? "totp"
    : transaction?.methods.includes("passkey") &&
        (!preferPassword || !transaction.methods.includes("password"))
      ? "passkey"
      : transaction?.methods.includes("password")
        ? "password"
        : null;
  async function run(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (
      operation.current ||
      ![
        "publication",
        "permission_change",
        "data_delete",
        "mcp_authorization",
        "credential_change",
      ].includes(purpose)
    )
      return;
    const form = event.currentTarget;
    const data = new FormData(form);
    const proof = String(data.get("proof") ?? "");
    form.reset();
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
      if (!transaction) {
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
  return (
    <form
      className="editorial-form__section"
      data-dirty-ignore
      onSubmit={run}
      aria-label={label}
    >
      <p>{description}</p>
      {transaction &&
        !second &&
        transaction.methods.includes("passkey") &&
        transaction.methods.includes("password") && (
          <Button
            type="button"
            variant="ghost"
            disabled={busy}
            onClick={() => setPreferPassword(!preferPassword)}
          >
            {preferPassword ? "用通行密钥" : "改用密码"}
          </Button>
        )}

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
      {transaction && method === "passkey" && <p>用已登记通行密钥确认。</p>}
      {transaction && !method && <p role="alert">当前没有可用的认证方式。</p>}
      {notice && <p role="alert">{notice}</p>}
      <Button type="submit" disabled={busy || (!!transaction && !method)}>
        {busy ? "正在确认…" : !transaction ? "发起身份确认" : "确认身份"}
      </Button>
      <Button
        type="button"
        variant="outline"
        onClick={() => {
          operation.current?.abort();
          cancel();
        }}
      >
        取消身份确认
      </Button>
    </form>
  );
}
