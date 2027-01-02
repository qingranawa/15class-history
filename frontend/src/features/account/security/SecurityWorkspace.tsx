import { SecurityMethodChoices } from "./SecurityMethodChoices";
import type { RecentProofPurpose } from "@/api/client";
import {
  lazy,
  Suspense,
  useEffect,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { z } from "zod/mini";
import { useSearchParams } from "react-router";
import { Fingerprint, Monitor, ShieldCheck, Clock3 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/controls";
import { Dialog } from "@/components/ui/dialog";
import { ErrorState, LoadingState, EmptyState } from "@/components/ui/states";
import { useSession } from "@/session/session-context";
import { Panel } from "../account-panel";
import { Turnstile } from "./SignInMethods";
import {
  dateTime,
  json,
  methodLabel,
  okSchema,
  providers,
  securitySchema,
  transactionSchema,
} from "./auth-ui-contract";
import RecentAuthenticationForm from "./RecentAuthenticationForm";
import {
  SecurityWorkspaceLayout,
  SecurityRow as Row,
  securityViewFromSearch,
} from "./SecurityWorkspaceLayout";
import { useSensitiveOperation } from "./use-sensitive-operation";
const Qr = lazy(() => import("./TotpQr"));
const RecentVerificationStatus = lazy(
  () => import("./RecentVerificationStatus"),
);

function passkeyStorageLabel(deviceType: string, backedUp: boolean): string {
  if (deviceType === "singleDevice" && !backedUp) return "设备绑定";
  if (deviceType === "multiDevice")
    return backedUp ? "可同步 · 已备份" : "可同步 · 尚未备份";
  return "存储状态未知";
}

const passkeysSchema = z.object({
  items: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      createdAt: z.number(),
      lastUsedAt: z.nullable(z.number()),
      deviceType: z.string(),
      backedUp: z.boolean(),
      transports: z.array(z.string()),
    }),
  ),
});
const sessionsSchema = z.object({
  items: z.array(
    z.object({
      id: z.string(),
      current: z.boolean(),
      createdAt: z.number(),
      lastSeenAt: z.number(),
      expiresAt: z.number(),
      methods: z.array(z.string()),
      assurance: z.string(),
      deviceLabel: z.nullable(z.string()),
    }),
  ),
  legacySessionNotice: z.optional(z.string()),
});
const socialSchema = z.object({
  items: z.array(
    z.object({
      id: z.string(),
      provider: z.enum(["apple", "google", "microsoft", "github"]),
      displayLabel: z.string(),
      linkedAt: z.number(),
      lastUsedAt: z.nullable(z.number()),
    }),
  ),
});
const trustedSchema = z.object({
  items: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      createdAt: z.number(),
      lastUsedAt: z.nullable(z.number()),
      expiresAt: z.number(),
      sessionActive: z.boolean(),
    }),
  ),
});
const eventsSchema = z.object({
  items: z.array(
    z.object({
      id: z.string(),
      kind: z.string(),
      createdAt: z.number(),
      deviceLabel: z.nullable(z.string()),
      result: z.string(),
      method: z.optional(z.nullable(z.string())),
      methods: z.optional(z.array(z.string())),
    }),
  ),
  nextCursor: z.optional(z.nullable(z.string())),
});
const eventLabel = (kind: string) =>
  (
    ({
      session_created: "登录成功",
      session_revoked: "会话已注销",
      other_sessions_revoked: "其他会话已注销",
      reauthenticated: "身份确认",
      passkey_registered: "新增通行密钥",
      passkey_renamed: "通行密钥重命名",
      passkey_revoked: "通行密钥已撤销",
      totp_enabled: "动态验证码已启用",
      totp_disabled: "动态验证码已停用",
      totp_recovered: "动态验证码已重新绑定",
      recovery_code_used: "恢复代码已使用",
      recovery_codes_regenerated: "恢复代码已重新生成",
      password_changed: "密码已修改",
      password_reset: "密码已重置",
      social_linked: "第三方账户已关联",
      social_unlinked: "第三方账户已解绑",
      enrollment_started: "开始登记认证方式",
      enrollment_consumed: "认证方式登记完成",
    }) as Record<string, string>
  )[kind] ?? "其他安全活动";
const eventResult = (result: string) =>
  (
    ({ success: "成功", pending: "进行中", recorded: "已记录" }) as Record<
      string,
      string
    >
  )[result] ?? "已记录";
const codesSchema = z.object({ recoveryCodes: z.array(z.string()) });
type ActionDialog = {
  kind:
    | "passkey"
    | "rename"
    | "totp"
    | "totp-disable"
    | "recovery"
    | "device"
    | "delete"
    | "email"
    | "reauth";
  title: string;
  id?: string;
  name?: string;
  path?: string;
  purpose?: RecentProofPurpose;
};
const list = (children: ReactNode) => (
  <ul className="security-item-list">{children}</ul>
);
export default function SecurityWorkspace({
  passwordPanel,
}: {
  passwordPanel: ReactNode;
}) {
  const { request, snapshot, signOut } = useSession();
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: ["auth-security", snapshot.identity?.id, snapshot.epoch],
    queryFn: ({ signal }) =>
      request!("/api/auth/security", securitySchema, { signal }),
    enabled: !!request,
    retry: false,
    staleTime: 0,
    gcTime: 0,
  });
  const enabled = query.data?.available;
  const metadataAvailable = Boolean(
    enabled?.recentVerificationAvailable &&
    enabled.passkey &&
    (query.data?.mfa.passkeyCount ?? 0) > 0,
  );
  const verificationKey = [
    "auth-recent-verification",
    snapshot.identity?.id,
    snapshot.epoch,
  ] as const;
  const voluntary = enabled?.voluntaryPasskeys || enabled?.voluntaryTotp;
  const [dialog, setDialog] = useState<ActionDialog | null>(null),
    [notice, setNotice] = useState(""),
    [reloginAfterCodes, setReloginAfterCodes] = useState(false),
    [emailHumanToken, setEmailHumanToken] = useState(""),
    [emailWidgetVersion, setEmailWidgetVersion] = useState(0);
  const [setup, setSetup] = useState<{
      transactionId: string;
      manualKey: string;
      otpAuthUri: string;
      expiresAt: number;
    } | null>(null),
    [codes, setCodes] = useState<string[] | null>(null),
    [emailStep, setEmailStep] = useState<{
      transactionId: string;
      expiresAt: number;
      purpose: string;
    } | null>(null),
    [oldEmailTx, setOldEmailTx] = useState<string | null>(null),
    [cursor, setCursor] = useState("");
  const [searchParams] = useSearchParams();
  const view = securityViewFromSearch(searchParams);
  const scope = snapshot.identity
    ? `${snapshot.identity.id}:${snapshot.epoch}:${searchParams.get("security") ?? ""}`
    : null;
  const operation = useSensitiveOperation(scope);
  useEffect(() => {
    setDialog(null);
    setSetup(null);
    setCodes(null);
    setReloginAfterCodes(false);
    setEmailStep(null);
    setOldEmailTx(null);
    setEmailHumanToken("");
    setNotice("");
  }, [scope]);
  const busy = operation.phase === "running" || operation.phase === "resuming";
  const baseKey = [
    "auth-security-detail",
    snapshot.identity?.id,
    snapshot.epoch,
  ];
  const passkeys = useQuery({
    queryKey: [...baseKey, "passkeys"],
    queryFn: ({ signal }) =>
      request!("/api/auth/passkeys", passkeysSchema, { signal }),
    enabled: !!request && !!enabled?.passkey && view === "passkeys",
    retry: false,
    gcTime: 0,
  });
  const sessions = useQuery({
    queryKey: [...baseKey, "sessions"],
    queryFn: ({ signal }) =>
      request!("/api/auth/sessions", sessionsSchema, { signal }),
    enabled: !!request && !!query.data && view === "sessions",
    retry: false,
    gcTime: 0,
  });
  const trusted = useQuery({
    queryKey: [...baseKey, "trusted"],
    queryFn: ({ signal }) =>
      request!("/api/auth/trusted-devices", trustedSchema, { signal }),
    enabled: !!request && !!query.data && view === "trusted",
    retry: false,
    gcTime: 0,
  });
  const social = useQuery({
    queryKey: [...baseKey, "social"],
    queryFn: ({ signal }) =>
      request!("/api/auth/social/accounts", socialSchema, { signal }),
    // Without configured providers, older linked accounts must still remain
    // discoverable. In the ordinary voluntary stage this request is absent.
    enabled:
      !!request &&
      !!query.data &&
      !voluntary &&
      (view === "social" || enabled?.socialProviders.length === 0),
    retry: false,
    gcTime: 0,
  });
  const events = useQuery({
    queryKey: [...baseKey, "events", cursor],
    queryFn: ({ signal }) =>
      request!(
        "/api/auth/security-events?limit=20" +
          (cursor ? "&cursor=" + encodeURIComponent(cursor) : ""),
        eventsSchema,
        { signal },
      ),
    enabled: !!request && !!query.data && view === "activity",
    retry: false,
    gcTime: 0,
  });
  function open(next: ActionDialog | null) {
    if (!next && reloginAfterCodes) void signOut();
    setReloginAfterCodes(false);
    setDialog(next);
    setNotice("");
    setSetup(null);
    setCodes(null);
    setEmailHumanToken("");
    setEmailWidgetVersion((value) => value + 1);
    setEmailStep(null);
    setOldEmailTx(null);
  }
  function refreshVerification() {
    if (metadataAvailable)
      void queryClient.invalidateQueries({ queryKey: verificationKey });
  }
  async function refresh(action: ActionDialog) {
    // Invalidate only the display data affected by the completed mutation.
    // Disabled detail queries remain invalidated and fetch when opened. Every
    // mutation and recent proof still goes through the live server request.
    const domains = ["events"];
    let summary = false;
    switch (action.kind) {
      case "passkey":
        summary = true;
        domains.push("passkeys");
        break;
      case "rename":
        domains.push("passkeys");
        break;
      case "device":
        domains.push("trusted");
        break;
      case "totp":
      case "totp-disable":
      case "recovery":
      case "email":
        summary = true;
        break;
      case "delete":
        if (action.path?.startsWith("/api/auth/passkeys/")) {
          summary = true;
          domains.push("passkeys");
        } else if (action.path?.startsWith("/api/auth/sessions/")) {
          domains.push("sessions", "trusted");
        } else if (action.path?.startsWith("/api/auth/trusted-devices/")) {
          domains.push("trusted");
        } else if (action.path?.startsWith("/api/auth/social/accounts/")) {
          summary = true;
          domains.push("social");
        }
        break;
    }
    if (action.kind !== "rename") refreshVerification();
    await Promise.allSettled([
      ...(summary ? [query.refetch()] : []),
      ...domains.map((domain) =>
        queryClient.invalidateQueries({
          queryKey: [...baseKey, domain],
        }),
      ),
    ]);
  }
  function cancel() {
    operation.cancel();
    open(null);
  }
  async function registerPasskey() {
    if (!request || operation.phase !== "idle") return;
    const action: ActionDialog = { kind: "passkey", title: "新增通行密钥" };
    open(action);
    await runAction(action, {}, "");
  }
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!dialog || !request || busy || operation.pending) return;
    const data = new FormData(event.currentTarget);
    const read = (key: string) => String(data.get(key) ?? "").trim();
    event.currentTarget.reset();
    await runAction(
      dialog,
      { name: read("name"), email: read("email") },
      read("code"),
    );
  }
  async function runAction(
    action: ActionDialog,
    fields: { name?: string; email?: string },
    firstCode: string,
  ) {
    if (!request) return;
    setNotice("");
    await operation.begin({
      title: action.title,
      purpose:
        action.kind === "rename" && metadataAvailable
          ? "account_metadata"
          : "credential_change",
      strongEnrollment: action.kind === "totp",
      ...(action.kind === "delete" &&
      action.path?.startsWith("/api/auth/passkeys/") &&
      enabled?.voluntaryPasskeys &&
      query.data?.mfa.passkeyCount === 1
        ? { methodHint: "password" as const }
        : action.kind === "totp" &&
            enabled?.voluntaryTotp &&
            snapshot.identity?.role !== "user"
          ? { methodHint: "passkey" as const }
          : {}),
      execute: async (signal) => {
        // Consume typed one-time secrets on the first attempt only; never retain
        // them for continuation or retry an uncertain mutation.
        const code = firstCode;
        firstCode = "";
        const check = () => {
          if (signal.aborted) throw new DOMException("Aborted", "AbortError");
        };
        const send = (body: unknown, method = "POST") =>
          json(body, signal, method);
        check();
        switch (action.kind) {
          case "passkey": {
            const tx = await request(
              "/api/auth/passkeys/register/options",
              z.extend(transactionSchema, { options: z.unknown() }),
              send({
                name:
                  (query.data?.mfa.passkeyCount ?? 0) > 0
                    ? `通行密钥 ${query.data!.mfa.passkeyCount + 1}`
                    : "通行密钥",
              }),
            );
            const sdk = await import("@simplewebauthn/browser");
            check();
            const abort = () => sdk.WebAuthnAbortService.cancelCeremony();
            signal.addEventListener("abort", abort, { once: true });
            let response: Awaited<ReturnType<typeof sdk.startRegistration>>;
            try {
              response = await sdk.startRegistration({
                optionsJSON: tx.options as Parameters<
                  typeof sdk.startRegistration
                >[0]["optionsJSON"],
              });
            } finally {
              signal.removeEventListener("abort", abort);
            }
            check();
            const result = await request(
              "/api/auth/passkeys/register/verify",
              z.extend(okSchema, {
                item: z.object({ id: z.string(), name: z.string() }),
              }),
              send({ transactionId: tx.transactionId, response }),
            );
            check();
            open({
              kind: "rename",
              title: "通行密钥已添加，可选命名",
              id: result.item.id,
              name: result.item.name,
            });
            await refresh(action);
            return;
          }
          case "rename":
            await request(
              "/api/auth/passkeys/" + encodeURIComponent(action.id!),
              okSchema,
              send({ name: fields.name }, "PUT"),
            );
            break;
          case "device":
            await request(
              "/api/auth/trusted-devices",
              okSchema,
              send({ name: fields.name }),
            );
            break;
          case "totp": {
            if (!setup) {
              const result = await request(
                "/api/auth/mfa/totp/setup",
                z.extend(transactionSchema, {
                  otpAuthUri: z.string(),
                  manualKey: z.string(),
                }),
                send({}),
              );
              check();
              setSetup(result);
              return;
            }
            if (setup.expiresAt * 1000 <= Date.now()) {
              setSetup(null);
              setNotice("设置已过期，请重新开始设置。");
              return;
            }
            if (!code) {
              setNotice("身份已确认，请输入验证器当前的动态验证码。");
              return;
            }
            const result = await request(
              "/api/auth/mfa/totp/enable",
              z.extend(codesSchema, {
                ok: z.literal(true),
                reloginRequired: z.optional(z.boolean()),
              }),
              send({ transactionId: setup.transactionId, code }),
            );
            check();
            setSetup(null);
            setCodes(result.recoveryCodes);
            if (result.reloginRequired) setReloginAfterCodes(true);
            else await refresh(action);
            return;
          }
          case "totp-disable": {
            const result = await request(
              "/api/auth/mfa/totp",
              z.extend(okSchema, { reloginRequired: z.optional(z.boolean()) }),
              { method: "DELETE", signal },
            );
            check();
            if (result.reloginRequired) {
              open(null);
              await signOut();
              return;
            }
            break;
          }
          case "recovery": {
            const result = await request(
              "/api/auth/mfa/recovery/regenerate",
              codesSchema,
              send({}),
            );
            check();
            setCodes(result.recoveryCodes);
            await refresh(action);
            return;
          }
          case "delete": {
            const result = await request(
              action.path!,
              z.extend(okSchema, { sessionRevoked: z.optional(z.boolean()) }),
              {
                signal,
                method: action.path?.endsWith("revoke-others")
                  ? "POST"
                  : "DELETE",
              },
            );
            check();
            if (
              result.sessionRevoked ||
              action.path?.endsWith("/" + query.data?.session.id)
            ) {
              open(null);
              await signOut();
              return;
            }
            break;
          }
          case "email": {
            if (!emailStep) {
              const purpose =
                query.data?.email.verified && !oldEmailTx
                  ? "change_old"
                  : oldEmailTx
                    ? "change_new"
                    : "verify";
              const tx = await request(
                "/api/auth/email/send",
                z.extend(transactionSchema, { ok: z.literal(true) }),
                send({
                  purpose,
                  ...(purpose !== "change_old" ? { email: fields.email } : {}),
                  ...(oldEmailTx ? { transactionId: oldEmailTx } : {}),
                  ...(emailHumanToken
                    ? { turnstileToken: emailHumanToken }
                    : {}),
                }),
              );
              check();
              setEmailStep({ ...tx, purpose });
              setEmailHumanToken("");
              setEmailWidgetVersion((value) => value + 1);
              return;
            }
            if (!code) {
              setNotice("身份已确认，请重新输入邮箱验证码。");
              return;
            }
            const proof = await request(
              "/api/auth/email/verify",
              z.extend(transactionSchema, { ok: z.literal(true) }),
              send({ transactionId: emailStep.transactionId, code }),
            );
            check();
            if (emailStep.purpose === "change_old") {
              setOldEmailTx(proof.transactionId);
              setEmailStep(null);
              return;
            }
            await request(
              "/api/auth/email/change",
              okSchema,
              send({ transactionId: proof.transactionId }),
            );
            break;
          }
          case "reauth":
            return;
        }
        check();
        open(null);
        await refresh(action);
        setNotice("操作已完成。");
      },
    });
  }
  function readState<T>(
    state: {
      isError: boolean;
      isLoading: boolean;
      isFetching: boolean;
      data?: { items: T[] } | undefined;
      refetch: () => Promise<unknown>;
    },
    render: (item: T) => ReactNode,
  ) {
    if (state.isError)
      return (
        <ErrorState
          title="读取失败"
          onRetry={() => {
            void state.refetch();
          }}
        />
      );
    if (state.isLoading || state.isFetching || !state.data)
      return <LoadingState label="正在加载" />;
    return state.data.items.length ? (
      list(state.data.items.map(render))
    ) : (
      <EmptyState title="暂无记录" />
    );
  }
  return (
    <div className="security-workspace">
      {query.isError ? (
        <>
          <SecurityWorkspaceLayout
            summaries={{ password: { status: "修改密码" } }}
            sections={{ password: passwordPanel }}
          />
          <ErrorState
            title="账户安全状态暂不可用"
            onRetry={() => void query.refetch()}
          />
        </>
      ) : !query.data ? (
        <LoadingState label="正在读取安全状态" />
      ) : (
        <SecurityWorkspaceLayout
          summaries={{
            password: {
              status: query.data.password.configured ? "已设置" : "尚未设置",
            },
            ...(enabled?.passkey || query.data.mfa.passkeyCount > 0
              ? {
                  passkeys: {
                    status: query.data.mfa.passkeyCount + " 个已登记",
                  },
                }
              : {}),
            ...(query.data.mfa.totpEnabled ||
            (enabled?.totp && enabled.totpRegistration !== false)
              ? {
                  totp: {
                    status: query.data.mfa.totpEnabled ? "已启用" : "未启用",
                  },
                }
              : {}),
            ...(query.data.mfa.recoveryCodesRemaining > 0 ||
            (enabled?.recovery && query.data.mfa.totpEnabled)
              ? {
                  recovery: {
                    status:
                      "剩余 " + query.data.mfa.recoveryCodesRemaining + " 个",
                  },
                }
              : {}),
            ...(enabled?.emailOtp || query.data.email.verified
              ? {
                  email: {
                    status: query.data.email.verified ? "已验证" : "尚未设置",
                  },
                }
              : {}),
            ...(!voluntary &&
            ((enabled?.socialProviders.length ?? 0) > 0 ||
              (social.data?.items.length ?? 0) > 0)
              ? {
                  social: {
                    status: "查看账户",
                  },
                }
              : {}),
            sessions: { status: "查看会话" },
            trusted: { status: "查看设备" },
            activity: { status: "查看记录" },
          }}
          introAction={
            !metadataAvailable ? (
              <Button
                type="button"
                variant="outline"
                onClick={() => open({ kind: "reauth", title: "重新确认身份" })}
              >
                确认身份
              </Button>
            ) : undefined
          }
          recentVerification={
            metadataAvailable && request ? (
              <Suspense fallback={<p role="status">正在读取近期身份验证…</p>}>
                <RecentVerificationStatus
                  key={snapshot.epoch}
                  read={request}
                  queryKey={verificationKey}
                  disabled={Boolean(dialog) || operation.phase !== "idle"}
                  onConfirm={() =>
                    open({
                      kind: "reauth",
                      title: "确认近期身份",
                      purpose: "account_metadata",
                    })
                  }
                />
              </Suspense>
            ) : undefined
          }
          sections={{
            password: passwordPanel,
            passkeys: (
              <Panel
                heading="已登记密钥"
                description="撤销后不可再用于登录。同步状态不代表已在多台设备使用。"
              >
                {list(
                  <Row
                    title={
                      enabled?.passkey || query.data.mfa.passkeyCount > 0
                        ? query.data.mfa.passkeyCount + " 个已登记"
                        : "当前未开放通行密钥"
                    }
                  >
                    {enabled?.passkey &&
                      enabled.passkeyRegistration !== false && (
                        <Button
                          type="button"
                          variant="outline"
                          onClick={() => void registerPasskey()}
                          disabled={
                            typeof window.PublicKeyCredential === "undefined"
                          }
                        >
                          添加通行密钥
                        </Button>
                      )}
                  </Row>,
                )}
                {enabled?.passkey ? (
                  readState(passkeys, (item) => (
                    <Row
                      key={item.id}
                      icon={Fingerprint}
                      title={item.name}
                      detail={
                        dateTime(item.createdAt) +
                        " 登记 · 最近使用：" +
                        dateTime(item.lastUsedAt) +
                        " · " +
                        passkeyStorageLabel(item.deviceType, item.backedUp)
                      }
                    >
                      <Button
                        variant="outline"
                        onClick={() =>
                          open({
                            kind: "rename",
                            title: "重命名通行密钥",
                            id: item.id,
                            name: item.name,
                          })
                        }
                      >
                        重命名
                      </Button>
                      <Button
                        variant="outline"
                        onClick={() =>
                          open({
                            kind: "delete",
                            title: "撤销通行密钥",
                            path:
                              "/api/auth/passkeys/" +
                              encodeURIComponent(item.id),
                          })
                        }
                      >
                        撤销
                      </Button>
                    </Row>
                  ))
                ) : (
                  <p>当前暂不能管理已登记通行密钥。</p>
                )}
              </Panel>
            ),
            totp: (
              <Panel
                heading="动态验证码"
                description="绑定验证器并保存恢复代码。"
              >
                {list(
                  <Row
                    title="动态验证码"
                    detail={
                      query.data.mfa.totpEnabled
                        ? enabled?.voluntaryTotp
                          ? "密码登录需动态验证码"
                          : enabled?.totp
                            ? "已启用"
                            : "已登记 · 新登记未开放"
                        : enabled?.totp && enabled.totpRegistration !== false
                          ? "未启用"
                          : "当前未开放"
                    }
                  >
                    {enabled?.totp &&
                      (query.data.mfa.totpEnabled ||
                        enabled.totpRegistration !== false) && (
                        <Button
                          variant="outline"
                          onClick={() =>
                            open({
                              kind: query.data.mfa.totpEnabled
                                ? "totp-disable"
                                : "totp",
                              title: query.data.mfa.totpEnabled
                                ? "停用动态验证码"
                                : "绑定动态验证码",
                            })
                          }
                        >
                          {query.data.mfa.totpEnabled ? "停用" : "设置"}
                        </Button>
                      )}
                  </Row>,
                )}
              </Panel>
            ),
            recovery: (
              <Panel
                heading="恢复代码"
                description="一次性恢复代码只能安全保存，无法再次显示。"
              >
                {list(
                  <Row
                    title="恢复代码"
                    detail={
                      enabled?.recovery
                        ? query.data.mfa.totpEnabled
                          ? "剩余 " +
                            query.data.mfa.recoveryCodesRemaining +
                            " 个"
                          : "仅已登记动态验证码的账户"
                        : "当前未开放"
                    }
                  >
                    {enabled?.recovery && query.data.mfa.totpEnabled && (
                      <Button
                        variant="outline"
                        onClick={() =>
                          open({ kind: "recovery", title: "重新生成恢复代码" })
                        }
                      >
                        重新生成
                      </Button>
                    )}
                  </Row>,
                )}
              </Panel>
            ),
            email: (
              <Panel heading="安全邮箱" description="管理经过验证的安全邮箱。">
                {list(
                  <Row
                    title="邮箱"
                    detail={
                      query.data.email.masked
                        ? query.data.email.masked +
                          (query.data.email.verified
                            ? " · 已验证"
                            : " · 未验证")
                        : "尚未设置"
                    }
                  >
                    {enabled?.emailOtp && (
                      <Button
                        variant="outline"
                        onClick={() =>
                          open({ kind: "email", title: "验证或变更邮箱" })
                        }
                      >
                        管理邮箱
                      </Button>
                    )}
                  </Row>,
                )}
              </Panel>
            ),
            social: (
              <Panel
                heading="第三方账户"
                description="仅显示已配置的提供商，不自动关联同邮箱的其他账户。"
              >
                {enabled?.socialProviders.map((provider) => (
                  <a
                    className="text-link"
                    key={provider}
                    href={"/api/auth/social/" + provider + "/start?intent=link"}
                  >
                    绑定 {providers[provider]}　
                  </a>
                ))}
                {readState(social, (item) => (
                  <Row
                    key={item.id}
                    title={providers[item.provider]}
                    detail={item.displayLabel + " · " + dateTime(item.linkedAt)}
                  >
                    <Button
                      variant="outline"
                      onClick={() =>
                        open({
                          kind: "delete",
                          title: "解除第三方绑定",
                          path:
                            "/api/auth/social/accounts/" +
                            encodeURIComponent(item.id),
                        })
                      }
                    >
                      解绑
                    </Button>
                  </Row>
                ))}
              </Panel>
            ),
            sessions: (
              <Panel
                heading="登录设备与会话"
                description="查看真实有效的会话；未知设备或不再使用的会话可以注销。"
              >
                {!sessions.isFetching && sessions.data?.legacySessionNotice && (
                  <p className="account-secondary">
                    {sessions.data.legacySessionNotice}
                  </p>
                )}
                {readState(sessions, (item) => (
                  <Row
                    key={item.id}
                    icon={Monitor}
                    title={
                      (item.deviceLabel?.trim()
                        ? item.deviceLabel
                        : "设备信息不可用") +
                      (item.current ? " · 当前会话" : "")
                    }
                    detail={
                      "最近活动 " +
                      dateTime(item.lastSeenAt) +
                      "，" +
                      item.methods.map(methodLabel).join("、")
                    }
                  >
                    <Button
                      variant="outline"
                      onClick={() =>
                        open({
                          kind: "delete",
                          title: item.current ? "退出当前会话" : "注销此会话",
                          path:
                            "/api/auth/sessions/" + encodeURIComponent(item.id),
                        })
                      }
                    >
                      {item.current ? "退出" : "注销"}
                    </Button>
                  </Row>
                ))}
                {!sessions.isFetching &&
                  !!sessions.data?.items.some((item) => !item.current) && (
                    <Button
                      variant="outline"
                      onClick={() =>
                        open({
                          kind: "delete",
                          title: "注销其他全部会话",
                          path: "/api/auth/sessions/revoke-others",
                        })
                      }
                    >
                      注销其他会话
                    </Button>
                  )}
              </Panel>
            ),
            trusted: (
              <Panel
                heading="可信设备"
                description="登记期限与关联会话有效期不同。此记录不代替多因素认证。"
              >
                {readState(trusted, (item) => (
                  <Row
                    key={item.id}
                    icon={ShieldCheck}
                    title={item.name}
                    detail={[
                      item.sessionActive ? "关联会话有效" : "关联会话已失效",
                      "登记期限至 " + dateTime(item.expiresAt),
                    ].join(" · ")}
                  >
                    <Button
                      variant="outline"
                      onClick={() =>
                        open({
                          kind: "delete",
                          title: "取消信任设备",
                          path:
                            "/api/auth/trusted-devices/" +
                            encodeURIComponent(item.id),
                        })
                      }
                    >
                      取消信任
                    </Button>
                  </Row>
                ))}
                {!trusted.isFetching && trusted.data && (
                  <Button
                    variant="outline"
                    onClick={() =>
                      open({ kind: "device", title: "信任当前设备" })
                    }
                  >
                    信任当前设备
                  </Button>
                )}
              </Panel>
            ),
            activity: (
              <Panel
                heading="登录与安全活动"
                description="查看已记录的账户安全事件。"
              >
                {readState(events, (item) => (
                  <Row
                    key={item.id}
                    icon={Clock3}
                    title={eventLabel(item.kind)}
                    detail={[
                      dateTime(item.createdAt),
                      item.deviceLabel,
                      item.methods?.length
                        ? item.methods.map(methodLabel).join("、")
                        : item.method
                          ? methodLabel(item.method)
                          : null,
                      eventResult(item.result),
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  />
                ))}
                {!events.isFetching && events.data?.nextCursor && (
                  <Button
                    variant="outline"
                    onClick={() => setCursor(events.data.nextCursor!)}
                  >
                    下一页
                  </Button>
                )}
                {!!cursor && (
                  <Button variant="ghost" onClick={() => setCursor("")}>
                    返回最新记录
                  </Button>
                )}
              </Panel>
            ),
          }}
        />
      )}
      {!dialog && notice && (
        <p className="account-notice" role="status">
          {notice}
        </p>
      )}
      <Dialog
        open={!!dialog}
        onOpenChange={(visible) => {
          if (!visible && !codes) cancel();
        }}
        title={
          operation.pending || dialog?.kind === "reauth"
            ? "确认您的身份"
            : (dialog?.title ?? "账户安全")
        }
      >
        {dialog &&
        (operation.pending || dialog.kind === "reauth") &&
        request ? (
          <RecentAuthenticationForm
            MethodChoices={SecurityMethodChoices}
            purpose={
              operation.pending?.purpose ??
              dialog.purpose ??
              "credential_change"
            }
            read={request}
            label="确认身份"
            description={
              (operation.pending?.purpose ?? dialog.purpose) ===
              "account_metadata"
                ? "请确认身份。确认后15分钟内可办理通行密钥名称修改，重要安全操作仍需单独确认。"
                : operation.pending
                  ? `${operation.pending.title}前，请完成一次身份验证，以保护账户安全。`
                  : "请选择已登记的方式确认身份，以保护账户安全。"
            }
            failureNotice="身份未确认，请重新验证。"
            requiredMethod={operation.pending?.method ?? "preferred"}
            confirmed={() => {
              if (
                (operation.pending?.purpose ?? dialog.purpose) ===
                "account_metadata"
              )
                refreshVerification();
              if (operation.pending) void operation.confirm();
              else {
                open(null);
                setNotice("身份已确认。");
              }
            }}
            cancel={cancel}
          />
        ) : (
          dialog && (
            <form
              className="account-form"
              onSubmit={(event) => void submit(event)}
            >
              {dialog.kind === "passkey" && (
                <p>
                  {busy
                    ? "请按设备系统提示创建通行密钥。"
                    : "通行密钥未完成。请核对列表与设备提示后再试。"}
                </p>
              )}
              {dialog.kind === "passkey" && !busy && operation.error && (
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => void runAction(dialog, {}, "")}
                >
                  重试创建
                </Button>
              )}
              {["rename", "device"].includes(dialog.kind) && (
                <label>
                  名称
                  <Input
                    name="name"
                    defaultValue={dialog.name ?? ""}
                    required
                    maxLength={64}
                  />
                </label>
              )}
              {dialog.kind === "totp" && enabled?.voluntaryTotp && !setup && (
                <p>
                  步骤 1 /
                  3：确认设置。启用后密码登录须动态验证码；已登记通行密钥仍可安全登录。请保存恢复代码并重新登录。
                  {snapshot.identity?.role !== "user" &&
                    "职员须保留已登记通行密钥；恢复码不支持职员在线恢复。"}
                </p>
              )}
              {dialog.kind === "totp" && setup && (
                <>
                  <p>步骤 2 / 3：绑定验证器</p>
                  <p>请用验证器扫描二维码，或手动输入密钥。</p>
                  <Suspense fallback={<LoadingState label="正在生成二维码" />}>
                    <Qr uri={setup.otpAuthUri} />
                  </Suspense>
                  <p className="security-code">{setup.manualKey}</p>
                  <label>
                    动态验证码
                    <Input
                      name="code"
                      inputMode="numeric"
                      autoComplete="one-time-code"
                      required
                    />
                  </label>
                </>
              )}
              {codes && (
                <>
                  <p>步骤 3 / 3：保存恢复代码</p>
                  <p>
                    请安全保存一次性恢复代码，关闭后无法再查看。
                    {reloginAfterCodes && "保存后请重新登录。"}
                  </p>
                  <ul className="security-code">
                    {codes.map((value, index) => (
                      <li key={index}>{value}</li>
                    ))}
                  </ul>
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => {
                      if (!navigator.clipboard) {
                        setNotice("复制不可用，请手动保存。");
                        return;
                      }
                      void navigator.clipboard.writeText(codes.join("\n")).then(
                        () => setNotice("已复制，请妥善保存。"),
                        () => setNotice("复制未完成，请手动保存。"),
                      );
                    }}
                  >
                    复制恢复代码
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => {
                      const url = URL.createObjectURL(
                        new Blob([codes.join("\n") + "\n"], {
                          type: "text/plain;charset=utf-8",
                        }),
                      );
                      const link = document.createElement("a");
                      link.href = url;
                      link.download = "recovery-codes.txt";
                      link.click();
                      setTimeout(() => URL.revokeObjectURL(url), 1000);
                    }}
                  >
                    下载恢复代码
                  </Button>
                  <Button type="button" onClick={() => open(null)}>
                    已保存
                  </Button>
                </>
              )}
              {dialog.kind === "email" &&
                (!emailStep ? (
                  (!query.data?.email.verified || oldEmailTx) && (
                    <label>
                      邮箱地址
                      <Input
                        name="email"
                        type="email"
                        autoComplete="email"
                        required
                      />
                    </label>
                  )
                ) : (
                  <label>
                    验证码
                    <Input
                      name="code"
                      inputMode="numeric"
                      autoComplete="one-time-code"
                      required
                    />
                  </label>
                ))}
              {dialog.kind === "email" &&
                !emailStep &&
                enabled?.turnstile.enabled && (
                  <Turnstile
                    key={emailWidgetVersion}
                    siteKey={enabled.turnstile.siteKey}
                    action="auth_email_send"
                    onToken={setEmailHumanToken}
                  />
                )}
              {["delete", "totp-disable", "recovery"].includes(dialog.kind) &&
                !codes && (
                  <p>
                    {enabled?.voluntaryPasskeys &&
                    dialog.path?.startsWith("/api/auth/passkeys/")
                      ? "撤销后现有会话退出；最后一把须先用密码确认。"
                      : "确认后将变更现有安全凭据或会话。请确保仍可登录账户。"}
                  </p>
                )}
              {(operation.error || notice) && (
                <p role="alert" className="account-notice">
                  {operation.error || notice}
                </p>
              )}
              {!codes && dialog.kind !== "passkey" && (
                <Button
                  type="submit"
                  disabled={
                    busy ||
                    Boolean(
                      dialog.kind === "email" &&
                      !emailStep &&
                      enabled?.turnstile.enabled &&
                      !emailHumanToken,
                    )
                  }
                >
                  {busy
                    ? "处理中…"
                    : dialog.kind === "totp" && !setup
                      ? "开始设置"
                      : dialog.kind === "email" && !emailStep
                        ? "发送验证码"
                        : dialog.kind === "rename"
                          ? "保存名称"
                          : dialog.kind === "totp"
                            ? "验证并启用"
                            : dialog.kind === "totp-disable"
                              ? "停用动态验证码"
                              : dialog.kind === "recovery"
                                ? "重新生成恢复代码"
                                : dialog.kind === "delete"
                                  ? dialog.title
                                  : dialog.kind === "device"
                                    ? "信任当前设备"
                                    : "继续验证"}
                </Button>
              )}
              {!codes && (
                <Button type="button" variant="ghost" onClick={cancel}>
                  {dialog.kind === "rename" && dialog.title.includes("已添加")
                    ? "暂不命名"
                    : "关闭"}
                </Button>
              )}
            </form>
          )
        )}
      </Dialog>
    </div>
  );
}
