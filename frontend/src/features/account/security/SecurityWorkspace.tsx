import { useState, type FormEvent, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { z } from "zod/mini";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/controls";
import { PasswordInput } from "@/components/ui/password-input";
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
  pendingSchema,
} from "./auth-ui-contract";
import qrcode from "qrcode-generator";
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
    }),
  ),
  nextCursor: z.optional(z.nullable(z.string())),
});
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
};
function Row({
  title,
  detail,
  children,
}: {
  title: string;
  detail?: string | undefined;
  children?: ReactNode;
}) {
  return (
    <li className="security-item">
      <div className="security-item-main">
        <strong>{title}</strong>
        {detail && <p className="account-secondary">{detail}</p>}
      </div>
      {children && <div className="security-actions">{children}</div>}
    </li>
  );
}
const list = (children: ReactNode) => (
  <ul className="security-item-list">{children}</ul>
);
export default function SecurityWorkspace({
  passwordPanel,
}: {
  passwordPanel: ReactNode;
}) {
  const { request, snapshot, signOut } = useSession();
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
  const voluntary = enabled?.voluntaryPasskeys || enabled?.voluntaryTotp;
  const [dialog, setDialog] = useState<ActionDialog | null>(null),
    [busy, setBusy] = useState(false),
    [notice, setNotice] = useState(""),
    [reloginAfterCodes, setReloginAfterCodes] = useState(false),
    [reauthSecondFactor, setReauthSecondFactor] = useState(false),
    [preferPassword, setPreferPassword] = useState(false),
    [emailHumanToken, setEmailHumanToken] = useState(""),
    [emailWidgetVersion, setEmailWidgetVersion] = useState(0);
  const [setup, setSetup] = useState<{
      transactionId: string;
      manualKey: string;
      otpAuthUri: string;
      expiresAt: number;
    } | null>(null),
    [codes, setCodes] = useState<string[] | null>(null),
    [verifyTx, setVerifyTx] = useState<{
      transactionId: string;
      methods: string[];
      expiresAt: number;
    } | null>(null),
    [emailStep, setEmailStep] = useState<{
      transactionId: string;
      expiresAt: number;
      purpose: string;
    } | null>(null),
    [oldEmailTx, setOldEmailTx] = useState<string | null>(null),
    [cursor, setCursor] = useState("");
  const baseKey = [
    "auth-security-detail",
    snapshot.identity?.id,
    snapshot.epoch,
  ];
  const passkeys = useQuery({
    queryKey: [...baseKey, "passkeys"],
    queryFn: ({ signal }) =>
      request!("/api/auth/passkeys", passkeysSchema, { signal }),
    enabled: !!request && !!enabled?.passkey,
    retry: false,
    gcTime: 0,
  });
  const sessions = useQuery({
    queryKey: [...baseKey, "sessions"],
    queryFn: ({ signal }) =>
      request!("/api/auth/sessions", sessionsSchema, { signal }),
    enabled: !!request && !!query.data,
    retry: false,
    gcTime: 0,
  });
  const trusted = useQuery({
    queryKey: [...baseKey, "trusted"],
    queryFn: ({ signal }) =>
      request!("/api/auth/trusted-devices", trustedSchema, { signal }),
    enabled: !!request && !!query.data,
    retry: false,
    gcTime: 0,
  });
  const social = useQuery({
    queryKey: [...baseKey, "social"],
    queryFn: ({ signal }) =>
      request!("/api/auth/social/accounts", socialSchema, { signal }),
    enabled: !!request && !!query.data && !voluntary,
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
    enabled: !!request && !!query.data,
    retry: false,
    gcTime: 0,
  });
  function open(next: ActionDialog | null) {
    if (!next && reloginAfterCodes) void signOut();
    setReloginAfterCodes(false);
    setPreferPassword(false);
    setDialog(next);
    setNotice("");
    setSetup(null);
    setCodes(null);
    setVerifyTx(null);
    setReauthSecondFactor(false);
    setEmailHumanToken("");
    setEmailWidgetVersion((value) => value + 1);
    setEmailStep(null);
    setOldEmailTx(null);
  }
  async function refresh() {
    await Promise.allSettled([
      query.refetch(),
      sessions.refetch(),
      trusted.refetch(),
      ...(!voluntary ? [social.refetch()] : []),
      events.refetch(),
      ...(enabled?.passkey ? [passkeys.refetch()] : []),
    ]);
  }
  async function run(task: () => Promise<void>) {
    if (busy || !request) return;
    setBusy(true);
    setNotice("");
    try {
      await task();
    } catch (error) {
      if (
        (error as { code?: string }).code ===
        "PASSKEY_PASSWORD_CONFIRMATION_REQUIRED"
      ) {
        open({ kind: "reauth", title: "用密码确认身份" });
        setPreferPassword(true);
        setNotice("撤销最后一把需先用密码确认，确认后重试。");
      } else if (
        (error as { code?: string }).code ===
        "PASSKEY_STRONG_ALTERNATIVE_REQUIRED"
      ) {
        setNotice("须保留至少一把通行密钥作为安全恢复途径。");
      } else if (
        (error as { code?: string }).code === "STRONG_FACTOR_REQUIRED" &&
        enabled?.voluntaryTotp &&
        dialog?.kind === "totp"
      ) {
        open({ kind: "reauth", title: "用通行密钥确认身份" });
        setNotice("职员须先登记通行密钥并确认身份。");
      } else if (
        (error as { code?: string }).code ===
        "TOTP_FACTOR_CONFIRMATION_REQUIRED"
      ) {
        open({ kind: "reauth", title: "确认认证方式" });
        setNotice("请用密码和动态验证码，或保留的通行密钥确认后重试。");
      } else if ((error as { code?: string }).code === "REAUTH_REQUIRED") {
        open({ kind: "reauth", title: "重新确认身份" });
        setNotice("确认身份后，请重新执行原操作。");
      } else setNotice("操作未完成，请检查输入、权限或网络后重试。");
    } finally {
      setBusy(false);
    }
  }
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!dialog || !request) return;
    const form = event.currentTarget,
      data = new FormData(form),
      read = (key: string) => String(data.get(key) ?? "").trim();
    const code = read("code"),
      name = read("name"),
      email = read("email"),
      password = String(data.get("password") ?? "");
    form.reset();
    await run(async () => {
      switch (dialog.kind) {
        case "passkey": {
          const tx = await request(
            "/api/auth/passkeys/register/options",
            z.extend(transactionSchema, { options: z.unknown() }),
            json({ name }),
          );
          const { startRegistration } = await import("@simplewebauthn/browser");
          const response = await startRegistration({
            optionsJSON: tx.options as Parameters<
              typeof startRegistration
            >[0]["optionsJSON"],
          });
          await request(
            "/api/auth/passkeys/register/verify",
            okSchema,
            json({ transactionId: tx.transactionId, response }),
          );
          break;
        }
        case "rename":
          await request(
            "/api/auth/passkeys/" + encodeURIComponent(dialog.id!),
            okSchema,
            json({ name }, undefined, "PUT"),
          );
          break;
        case "device":
          await request("/api/auth/trusted-devices", okSchema, json({ name }));
          break;
        case "totp": {
          if (!setup) {
            setSetup(
              await request(
                "/api/auth/mfa/totp/setup",
                z.extend(transactionSchema, {
                  otpAuthUri: z.string(),
                  manualKey: z.string(),
                }),
                json({}),
              ),
            );
            return;
          }
          const result = await request(
            "/api/auth/mfa/totp/enable",
            z.extend(codesSchema, {
              ok: z.literal(true),
              reloginRequired: z.optional(z.boolean()),
            }),
            json({ transactionId: setup.transactionId, code }),
          );
          setSetup(null);
          setCodes(result.recoveryCodes);
          if (result.reloginRequired) setReloginAfterCodes(true);
          else await refresh();
          return;
        }
        case "totp-disable": {
          const result = await request(
            "/api/auth/mfa/totp",
            z.extend(okSchema, { reloginRequired: z.optional(z.boolean()) }),
            { method: "DELETE" },
          );
          if (result.reloginRequired) {
            open(null);
            await signOut();
            return;
          }
          break;
        }
        case "recovery":
          setCodes(
            (
              await request(
                "/api/auth/mfa/recovery/regenerate",
                codesSchema,
                json({}),
              )
            ).recoveryCodes,
          );
          await refresh();
          return;
        case "delete":
          await request(dialog.path!, okSchema, {
            method: dialog.path?.endsWith("revoke-others") ? "POST" : "DELETE",
          });
          if (dialog.path?.endsWith("/" + query.data?.session.id))
            await signOut();
          break;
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
              json({
                purpose,
                ...(purpose !== "change_old" ? { email } : {}),
                ...(oldEmailTx ? { transactionId: oldEmailTx } : {}),
                ...(emailHumanToken ? { turnstileToken: emailHumanToken } : {}),
              }),
            );
            setEmailStep({ ...tx, purpose });
            setEmailHumanToken("");
            setEmailWidgetVersion((value) => value + 1);
            return;
          }
          const proof = await request(
            "/api/auth/email/verify",
            z.extend(transactionSchema, { ok: z.literal(true) }),
            json({ transactionId: emailStep.transactionId, code }),
          );
          if (emailStep.purpose === "change_old") {
            setOldEmailTx(proof.transactionId);
            setEmailStep(null);
            return;
          }
          await request(
            "/api/auth/email/change",
            okSchema,
            json({ transactionId: proof.transactionId }),
          );
          break;
        }
        case "reauth": {
          if (!verifyTx) {
            setVerifyTx(
              await request(
                "/api/auth/reauth/start",
                z.extend(transactionSchema, { methods: z.array(z.string()) }),
                json({ purpose: "credential_change" }),
              ),
            );
            return;
          }
          const method = read("method");
          if (reauthSecondFactor) {
            await request(
              "/api/auth/mfa/totp/verify",
              okSchema,
              json({ transactionId: verifyTx.transactionId, code }),
            );
            break;
          }
          if (method === "passkey") {
            const tx = await request(
              "/api/auth/passkeys/reauth/options",
              z.extend(transactionSchema, { options: z.unknown() }),
              json({
                purpose: "credential_change",
                transactionId: verifyTx.transactionId,
              }),
            );
            const { startAuthentication } =
              await import("@simplewebauthn/browser");
            const response = await startAuthentication({
              optionsJSON: tx.options as Parameters<
                typeof startAuthentication
              >[0]["optionsJSON"],
            });
            await request(
              "/api/auth/passkeys/reauth/verify",
              okSchema,
              json({ transactionId: tx.transactionId, response }),
            );
            break;
          }
          const result = await request(
            "/api/auth/reauth/verify",
            z.union([okSchema, pendingSchema]),
            json({
              transactionId: verifyTx.transactionId,
              method,
              proof: method === "password" ? password : code,
            }),
          );
          if ("status" in result) {
            if (
              result.status !== "requires_factor" ||
              !result.methods.includes("totp")
            )
              throw new Error("认证方式不受支持");
            setVerifyTx(result);
            setReauthSecondFactor(true);
            return;
          }
          break;
        }
      }
      open(null);
      await refresh();
      setNotice("操作已完成。");
    });
  }
  function readState<T>(
    state: {
      isError: boolean;
      isLoading: boolean;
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
    if (state.isLoading || !state.data)
      return <LoadingState label="正在加载" />;
    return state.data.items.length ? (
      list(state.data.items.map(render))
    ) : (
      <EmptyState title="暂无记录" />
    );
  }
  return (
    <div className="security-workspace">
      {passwordPanel}
      {query.isError ? (
        <ErrorState
          title="账户安全状态暂不可用"
          onRetry={() => void query.refetch()}
        />
      ) : !query.data ? (
        <LoadingState label="正在读取安全状态" />
      ) : (
        <>
          <Panel
            heading="认证方式"
            description="管理已登记的安全凭据。所有更新以服务端确认结果为准。"
          >
            <Button
              type="button"
              variant="outline"
              onClick={() => open({ kind: "reauth", title: "重新确认身份" })}
            >
              确认身份
            </Button>
            {list(
              <>
                <Row
                  title="通行密钥"
                  detail={
                    enabled?.passkey
                      ? query.data.mfa.passkeyCount + " 个已登记"
                      : "当前未开放通行密钥"
                  }
                >
                  {enabled?.passkey &&
                    enabled.passkeyRegistration !== false && (
                      <Button
                        type="button"
                        variant="outline"
                        onClick={() =>
                          open({ kind: "passkey", title: "新增通行密钥" })
                        }
                        disabled={
                          typeof window.PublicKeyCredential === "undefined"
                        }
                      >
                        新增
                      </Button>
                    )}
                </Row>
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
                </Row>
                <Row
                  title="邮箱"
                  detail={
                    query.data.email.masked
                      ? query.data.email.masked +
                        (query.data.email.verified ? " · 已验证" : " · 未验证")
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
                </Row>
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
                </Row>
                <Row
                  title="认证策略"
                  detail={
                    query.data.policy.requiredMethods.length
                      ? "所需认证：" +
                        query.data.policy.requiredMethods
                          .map(methodLabel)
                          .join("、")
                      : "按照账户安全策略进行认证"
                  }
                />
              </>,
            )}
          </Panel>
          {enabled?.passkey && (
            <Panel
              heading="我的通行密钥"
              description="可以登记多个独立通行密钥；撤销后不可再用于登录。备份状态来自凭据最近一次登记或验证，不代表已在多台设备使用。"
            >
              {readState(passkeys, (item) => (
                <Row
                  key={item.id}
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
                          "/api/auth/passkeys/" + encodeURIComponent(item.id),
                      })
                    }
                  >
                    撤销
                  </Button>
                </Row>
              ))}
            </Panel>
          )}
          {!voluntary && (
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
          )}
          <Panel
            heading="登录设备与会话"
            description="查看真实有效的会话；未知设备或不再使用的会话可以注销。"
          >
            {sessions.data?.legacySessionNotice && (
              <p className="account-secondary">
                {sessions.data.legacySessionNotice}
              </p>
            )}
            {readState(sessions, (item) => (
              <Row
                key={item.id}
                title={
                  (item.deviceLabel?.trim() ? item.deviceLabel : "未命名设备") +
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
                      path: "/api/auth/sessions/" + encodeURIComponent(item.id),
                    })
                  }
                >
                  {item.current ? "退出" : "注销"}
                </Button>
              </Row>
            ))}
            {!!sessions.data?.items.some((item) => !item.current) && (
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
          <Panel
            heading="可信设备"
            description="登记期限与关联会话有效期不同。此记录不代替多因素认证。"
          >
            {readState(trusted, (item) => (
              <Row
                key={item.id}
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
            {trusted.data && (
              <Button
                variant="outline"
                onClick={() => open({ kind: "device", title: "信任当前设备" })}
              >
                信任当前设备
              </Button>
            )}
          </Panel>
          <Panel
            heading="登录与安全活动"
            description="查看已记录的账户安全事件。"
          >
            {readState(events, (item) => (
              <Row
                key={item.id}
                title={item.kind}
                detail={[
                  dateTime(item.createdAt),
                  item.deviceLabel,
                  item.result,
                ]
                  .filter(Boolean)
                  .join(" · ")}
              />
            ))}
            {events.data?.nextCursor && (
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
        </>
      )}
      {!dialog && notice && (
        <p className="account-notice" role="status">
          {notice}
        </p>
      )}
      <Dialog
        open={!!dialog}
        onOpenChange={(visible) => {
          if (!visible && !busy) open(null);
        }}
        title={dialog?.title ?? "账户安全"}
      >
        {dialog && (
          <form
            className="account-form"
            onSubmit={(event) => void submit(event)}
          >
            {["passkey", "rename", "device"].includes(dialog.kind) && (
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
                启用后密码登录须动态验证码；已登记通行密钥仍可安全登录。请保存恢复代码并重新登录。
                {snapshot.identity?.role !== "user" &&
                  "职员须保留已登记通行密钥；恢复码不支持职员在线恢复。"}
              </p>
            )}
            {dialog.kind === "totp" && setup && (
              <>
                <p>请用验证器扫描二维码，或手动输入密钥。</p>
                <Qr uri={setup.otpAuthUri} />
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
                <p>
                  请安全保存一次性恢复代码，关闭后无法再查看。
                  {reloginAfterCodes && "保存后请重新登录。"}
                </p>
                <ul className="security-code">
                  {codes.map((value, index) => (
                    <li key={index}>{value}</li>
                  ))}
                </ul>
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
            {dialog.kind === "reauth" &&
              verifyTx &&
              !reauthSecondFactor &&
              verifyTx.methods.includes("passkey") &&
              verifyTx.methods.includes("password") && (
                <Button
                  type="button"
                  variant="ghost"
                  disabled={busy}
                  onClick={() => setPreferPassword(!preferPassword)}
                >
                  {preferPassword ? "用通行密钥" : "改用密码"}
                </Button>
              )}
            {dialog.kind === "reauth" &&
              verifyTx &&
              (!reauthSecondFactor &&
              (!preferPassword || !verifyTx.methods.includes("password")) &&
              verifyTx.methods.includes("passkey") ? (
                <>
                  <Input type="hidden" name="method" value="passkey" />
                  <p>用已登记通行密钥确认。</p>
                </>
              ) : !reauthSecondFactor &&
                verifyTx.methods.includes("password") ? (
                <>
                  <Input type="hidden" name="method" value="password" />
                  <label>
                    当前密码
                    <PasswordInput
                      name="password"
                      autoComplete="current-password"
                      required
                    />
                  </label>
                </>
              ) : verifyTx.methods.includes("totp") ? (
                <>
                  <Input type="hidden" name="method" value="totp" />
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
              ) : (
                <p role="status">
                  此操作需要其他安全凭据，请使用已登记通行密钥。
                </p>
              ))}
            {["delete", "totp-disable", "recovery"].includes(dialog.kind) &&
              !codes && (
                <p>
                  {enabled?.voluntaryPasskeys &&
                  dialog.path?.startsWith("/api/auth/passkeys/")
                    ? "撤销后现有会话退出；最后一把须先用密码确认。"
                    : "确认后将变更现有安全凭据或会话。请确保仍可登录账户。"}
                </p>
              )}
            {notice && (
              <p role="alert" className="account-notice">
                {notice}
              </p>
            )}
            {!codes && (
              <Button
                type="submit"
                disabled={
                  busy ||
                  Boolean(
                    dialog.kind === "email" &&
                    !emailStep &&
                    enabled?.turnstile.enabled &&
                    !emailHumanToken,
                  ) ||
                  !!(
                    dialog.kind === "reauth" &&
                    verifyTx &&
                    !verifyTx.methods.some(
                      (method) =>
                        method === "password" ||
                        method === "totp" ||
                        method === "passkey",
                    )
                  )
                }
              >
                {busy
                  ? "处理中…"
                  : dialog.kind === "totp" && !setup
                    ? "开始设置"
                    : dialog.kind === "email" && !emailStep
                      ? "发送验证码"
                      : "确认"}
              </Button>
            )}
            <Button
              type="button"
              variant="ghost"
              disabled={busy}
              onClick={() => open(null)}
            >
              关闭
            </Button>
          </form>
        )}
      </Dialog>
    </div>
  );
}
function Qr({ uri }: { uri: string }) {
  const code = qrcode(0, "M");
  code.addData(uri);
  code.make();
  return (
    <img
      src={code.createDataURL(4, 4)}
      alt="动态验证码绑定二维码"
      width={200}
      height={200}
    />
  );
}
