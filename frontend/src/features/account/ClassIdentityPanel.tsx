import { SecurityMethodChoices } from "./security/SecurityMethodChoices";
import { lazy, Suspense, useState, type FormEvent } from "react";
import { useQuery } from "@tanstack/react-query";
import { z } from "zod";
import { BadgeCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ApiError } from "@/api/client";
import { Dialog } from "@/components/ui/dialog";
import { ErrorState, LoadingState } from "@/components/ui/states";
import { AccountPageSkeleton } from "@/components/ui/page-skeletons";
import { PasswordInput } from "@/components/ui/password-input";
import { useSession } from "@/session/session-context";
import { Panel } from "./account-panel";
import { useLocalRequest } from "./use-local-request";
import { useAuthCapabilities } from "./security/use-auth-capabilities";
import { useSensitiveOperation } from "./security/use-sensitive-operation";
const IdentityReauth = lazy(
  () => import("./security/RecentAuthenticationForm"),
);
const rosterIdentityResponse = z.object({
  rosterIdentity: z
    .object({ examNo: z.string(), legalName: z.string() })
    .nullable(),
  attemptsRemaining: z.number().int().min(0).max(5).optional(),
  retryAt: z.number().nullable().optional(),
  cooldownUntil: z.number().nullable().optional(),
});
const rosterUnbindResponse = z.object({
  rosterVerified: z.literal(false),
  cooldownUntil: z.number(),
});

export default function ClassIdentityPanel({
  onDirty,
}: {
  onDirty: (dirty: boolean) => void;
}) {
  const { snapshot, request, retryRestore } = useSession();
  const operation = useLocalRequest();
  const [pending, setPending] = useState(false);
  const [notice, setNotice] = useState<{
    text: string;
    error?: boolean;
  } | null>(null);
  const identity = snapshot.identity;
  const capabilities = useAuthCapabilities();
  const unified = capabilities?.unifiedAuth === true;
  const [confirmUnbind, setConfirmUnbind] = useState(false);
  const continuation = useSensitiveOperation(
    identity ? `${identity.id}:${snapshot.epoch}` : null,
  );
  const busy = pending || continuation.phase !== "idle";
  const rosterQuery = useQuery({
    queryKey: ["account", "roster-identity", identity?.id, snapshot.epoch],
    enabled: !!identity && !!request,
    queryFn: ({ signal }) => {
      return request!("/api/auth/roster/identity", rosterIdentityResponse, {
        signal,
      });
    },
  });

  const rosterState = rosterQuery.data;
  const dateText = (value: number) =>
    new Date(value * 1000).toLocaleString("zh-CN", {
      timeZone: "Asia/Shanghai",
      hour12: false,
    });
  async function unbind(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!request || !identity?.rosterVerified || busy) return;
    const form = event.currentTarget;
    if (unified) {
      setNotice(null);
      await continuation.begin({
        purpose: "credential_change",
        title: "解除班级身份绑定",
        execute: async (signal) => {
          const result = await request(
            "/api/auth/roster/unbind",
            rosterUnbindResponse,
            {
              method: "POST",
              signal,
              body: JSON.stringify({ confirm: true }),
            },
          );
          if (signal.aborted) return;
          setConfirmUnbind(false);
          onDirty(false);
          setNotice({
            text: `身份已解绑，${dateText(result.cooldownUntil)} 后可重新验证。`,
          });
          retryRestore();
        },
      });
      return;
    }
    const input = new FormData(form);
    const currentPassword = String(input.get("currentPassword") ?? "");
    input.delete("currentPassword");
    const controller = operation.begin();
    if (!controller) return;
    setPending(true);
    setNotice(null);
    try {
      const result = await request(
        "/api/auth/roster/unbind",
        rosterUnbindResponse,
        {
          method: "POST",
          signal: controller.signal,
          body: JSON.stringify({
            confirm: true,
            currentPassword,
          }),
        },
      );
      if (!controller.signal.aborted) {
        form.reset();
        setConfirmUnbind(false);
        onDirty(false);
        setNotice({
          text: `身份已解绑，${dateText(result.cooldownUntil)} 后可重新验证。`,
        });
        retryRestore();
      }
    } catch (error) {
      if (!controller.signal.aborted) {
        setNotice({
          text:
            error instanceof ApiError && error.status === 401
              ? "身份确认失败，请重新确认。"
              : "暂时无法解绑，请稍后重试。",
          error: true,
        });
      }
    } finally {
      operation.end(controller);
      if (!controller.signal.aborted) setPending(false);
    }
  }

  return (
    <Panel
      heading="认证状态"
      description="班级身份由服务端核验；解绑后原账户等待7天方可重新验证。"
    >
      {identity?.rosterVerified ? (
        <div aria-label="本人班级身份">
          <p className="account-status">
            <BadgeCheck size={18} aria-hidden="true" /> 已认证
          </p>
          {rosterQuery.isLoading ? (
            <AccountPageSkeleton />
          ) : rosterQuery.data?.rosterIdentity ? (
            <dl>
              <div>
                <dt>姓名</dt>
                <dd>{rosterQuery.data.rosterIdentity.legalName}</dd>
              </div>
              <div>
                <dt>考号</dt>
                <dd>
                  •••••••{rosterQuery.data.rosterIdentity.examNo.slice(-3)}
                </dd>
              </div>
            </dl>
          ) : rosterQuery.isError ? (
            <ErrorState
              title="身份信息暂时无法读取"
              onRetry={() => {
                void rosterQuery.refetch();
              }}
            />
          ) : (
            <p className="account-secondary">
              身份信息暂时无法读取，请重新登录后查看。
            </p>
          )}
          {!confirmUnbind ? (
            <Button
              variant="outline"
              onClick={() => {
                setConfirmUnbind(true);
                setNotice(null);
              }}
              disabled={busy}
            >
              解除班级身份绑定
            </Button>
          ) : (
            <div className="account-form">
              <p className="account-secondary">
                解除后将失去班级身份所派生的访问权限，原账户进入7天冷却；既有档案与委员会职务不会被删除。
              </p>
              <form onSubmit={(event) => void unbind(event)}>
                {!unified && (
                  <label>
                    当前密码
                    <PasswordInput
                      name="currentPassword"
                      autoComplete="current-password"
                      required
                    />
                  </label>
                )}
                <Button type="submit" disabled={busy}>
                  {busy ? "正在解绑…" : "确认解绑"}
                </Button>{" "}
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => {
                    continuation.cancel();
                    setConfirmUnbind(false);
                  }}
                  disabled={busy}
                >
                  取消
                </Button>
              </form>
              {continuation.error && (
                <p role="alert" className="account-notice">
                  {continuation.error}
                </p>
              )}
              <Dialog
                open={!!continuation.pending}
                onOpenChange={(open) => {
                  if (!open) {
                    continuation.cancel();
                    setConfirmUnbind(false);
                  }
                }}
                title="确认您的身份"
                description="身份确认成功后自动继续您已确认的解绑操作。"
              >
                {continuation.pending && request && (
                  <Suspense
                    fallback={<LoadingState label="正在加载身份确认" />}
                  >
                    <IdentityReauth
                      MethodChoices={SecurityMethodChoices}
                      purpose={continuation.pending.purpose}
                      requiredMethod={continuation.pending.method}
                      read={request}
                      label="解绑身份确认"
                      description="请确认身份，尚未解除绑定。"
                      failureNotice="身份确认未完成，尚未解绑。"
                      confirmed={() => {
                        void continuation.confirm();
                      }}
                      cancel={() => {
                        continuation.cancel();
                        setConfirmUnbind(false);
                      }}
                    />
                  </Suspense>
                )}
              </Dialog>
            </div>
          )}
        </div>
      ) : (
        <>
          <p className="account-secondary">班级身份：未激活</p>
          {rosterQuery.isLoading ? (
            <AccountPageSkeleton />
          ) : rosterQuery.isError ? (
            <ErrorState
              title="验证状态暂时无法读取"
              onRetry={() => void rosterQuery.refetch()}
            />
          ) : (
            <>
              {rosterState?.cooldownUntil != null && (
                <p className="account-secondary" role="status">
                  冷却期至 {dateText(rosterState.cooldownUntil)}
                  ，到期后可重新验证。
                </p>
              )}
              {rosterState?.attemptsRemaining === 0 && (
                <p className="account-secondary" role="status">
                  本账户24小时错误验证次数已达上限
                  {rosterState.retryAt != null
                    ? `，${dateText(rosterState.retryAt)} 后可重试。`
                    : "。"}
                </p>
              )}
              <p className="account-secondary" role="status">
                班级身份在线核验暂不可用。当前不接受姓名或考号作为单独的身份凭据。
              </p>
            </>
          )}
        </>
      )}
      {notice && (
        <p className="account-notice" role={notice.error ? "alert" : "status"}>
          {notice.text}
        </p>
      )}
    </Panel>
  );
}
