import type { RecentProofPurpose } from "@/api/client";

export type ConfirmationMethod = "preferred" | "password" | "passkey";
export type SensitiveIntent = {
  purpose: RecentProofPurpose;
  title: string;
  execute: (signal: AbortSignal) => Promise<void>;
  /** Only a TOTP enrollment may request the staff passkey alternative. */
  strongEnrollment?: boolean;
  /** Narrow a known operation to its required method, subject to server methods. */
  methodHint?: ConfirmationMethod;
};
export type PendingConfirmation = {
  purpose: RecentProofPurpose;
  title: string;
  method: ConfirmationMethod;
};
export type SensitiveState = {
  phase: "idle" | "running" | "confirmation" | "resuming";
  pending: PendingConfirmation | null;
  error: string | null;
};
const idle: SensitiveState = { phase: "idle", pending: null, error: null };
const failure = "操作未完成，请检查状态后重试。";

function confirmationMethod(
  error: unknown,
  intent: SensitiveIntent,
): ConfirmationMethod | null {
  if (!error || typeof error !== "object" || !("code" in error)) return null;
  if (
    "reauthPurpose" in error &&
    error.reauthPurpose &&
    error.reauthPurpose !== intent.purpose
  )
    return null;
  switch (error.code) {
    case "REAUTH_REQUIRED":
    case "TOTP_FACTOR_CONFIRMATION_REQUIRED":
      return intent.methodHint ?? "preferred";
    case "PASSKEY_PASSWORD_CONFIRMATION_REQUIRED":
      return "password";
    case "STRONG_FACTOR_REQUIRED":
      return intent.strongEnrollment ? "passkey" : null;
    default:
      return null;
  }
}

/** One in-memory operation, bound to its original identity and explicit intent.
 * Only a known precondition denial is eligible for a continuation. Never auto
 * retry a transport failure, an uncertain mutation, or a second denial. */
export function createSensitiveOperation(
  onChange: (state: SensitiveState) => void,
) {
  let state = idle;
  let active: { intent: SensitiveIntent; controller: AbortController } | null =
    null;
  function publish(next: SensitiveState) {
    state = next;
    onChange(next);
  }
  function cancel() {
    active?.controller.abort();
    active = null;
    publish(idle);
  }
  async function perform(job: NonNullable<typeof active>, resume: boolean) {
    const current = () => active === job && !job.controller.signal.aborted;
    publish({
      phase: resume ? "resuming" : "running",
      pending: null,
      error: null,
    });
    try {
      await job.intent.execute(job.controller.signal);
      if (!current()) return;
      active = null;
      publish(idle);
    } catch (error) {
      if (!current()) return;
      const method = !resume && confirmationMethod(error, job.intent);
      if (method) {
        publish({
          phase: "confirmation",
          pending: {
            purpose: job.intent.purpose,
            title: job.intent.title,
            method,
          },
          error: null,
        });
        return;
      }
      active = null;
      publish({
        ...idle,
        error:
          (error as { code?: unknown } | null)?.code ===
          "PASSKEY_STRONG_ALTERNATIVE_REQUIRED"
            ? "须保留至少一把通行密钥作为安全恢复途径。"
            : (error as { code?: unknown } | null)?.code ===
                "STRONG_SESSION_REQUIRED"
              ? "请使用已登记的强认证方式重新登录后登记可信设备。"
              : failure,
      });
    }
  }
  return {
    async begin(intent: SensitiveIntent) {
      if (active) return;
      const job = { intent, controller: new AbortController() };
      active = job;
      await perform(job, false);
    },
    /** Call exclusively from the server-confirmed authentication callback. */
    async confirm() {
      if (state.phase !== "confirmation" || !active) return;
      await perform(active, true);
    },
    cancel,
  };
}
