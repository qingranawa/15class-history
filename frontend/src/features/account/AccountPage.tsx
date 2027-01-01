import {
  lazy,
  Suspense,
  useEffect,
  useRef,
  useState,
  type FormEvent,
} from "react";
import { useQuery } from "@tanstack/react-query";
import { z } from "zod";
import { Button } from "@/components/ui/button";
import { ApiError } from "@/api/client";
import { Dialog } from "@/components/ui/dialog";
import {
  BadgeCheck,
  KeyRound,
  BookUser,
  UserRound,
  ShieldCheck,
  CircleAlert,
  Clock3,
  Link2,
  Unlink2,
  ChevronRight,
  FileText,
  LayoutDashboard,
} from "lucide-react";
import { Link, useLocation, useBlocker, useSearchParams } from "react-router";
import { canSignOutWithUnsavedWork } from "@/app/before-session-exit";
import {
  AccountShell,
  SettingsSkeleton,
  AccountProfile,
  accountHref,
  accountLabel,
  accountTabs,
} from "./AccountShell";
import { Breadcrumb } from "@/components/shared/Breadcrumb";
import { EmptyState, ErrorState, LoadingState } from "@/components/ui/states";
import {
  AccountPageSkeleton,
  TablePageSkeleton,
} from "@/components/ui/page-skeletons";
import { isStaffRole, permissionLabel } from "@/session/staff-roles";
import { useSession } from "@/session/session-context";
import { savedPassword, useMySubmissions } from "./account-data";
import { accountError } from "./account-errors";

import { useLocalRequest } from "./use-local-request";
import "./account.css";

import { Select } from "@/components/ui/controls";
import "./account-center.css";
import { PasswordInput } from "@/components/ui/password-input";

import { Panel, dateLabel } from "./account-panel";
const SecurityWorkspace = lazy(() => import("./security/SecurityWorkspace"));
import "./security/security-ui.css";
import { useAuthCapabilities } from "./security/use-auth-capabilities";
const OwnApplications = lazy(() => import("./OwnApplications"));
const PublicOAuthManagement = lazy(() =>
  import("./PublicOAuthPage").then(({ PublicOAuthManagement }) => ({
    default: PublicOAuthManagement,
  })),
);
const PublicationNotices = lazy(() =>
  import("@/features/publications/PublicationNotices").then(
    ({ PublicationNotices }) => ({ default: PublicationNotices }),
  ),
);
const OwnTickets = lazy(() =>
  import("./OwnTickets").then(({ OwnTickets }) => ({ default: OwnTickets })),
);
const decisionLabels = new Map([
  ["pending", "待处理"],
  ["accepted", "已采纳"],
  ["rejected", "未采纳"],
]);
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

function excerpt(value: string | null | undefined) {
  const text = value?.replace(/\s+/g, " ").trim() ?? "";
  return text.length > 120 ? text.slice(0, 120) + "…" : text || "未填写正文";
}

function OwnSubmissions() {
  const query = useMySubmissions();
  const [params, setParams] = useSearchParams();
  const filter = params.get("submissionStatus") ?? "all";
  const setFilter = (value: string) =>
    setParams(
      (current) => {
        const next = new URLSearchParams(current);
        if (value === "all") next.delete("submissionStatus");
        else next.set("submissionStatus", value);
        return next;
      },
      { preventScrollReset: true },
    );
  const rows =
    query.error instanceof ApiError &&
    [401, 403, 404].includes(query.error.status)
      ? undefined
      : query.data;
  return (
    <Panel
      heading="投稿记录"
      description="查看编委会对你提交的内容建议的处理结果。"
      caption={
        rows && <span className="account-decision">{rows.length} 条</span>
      }
    >
      {query.isError ? (
        <ErrorState
          title="投稿记录加载失败"
          onRetry={() => {
            void query.refetch();
          }}
        />
      ) : !rows ? (
        <TablePageSkeleton rows={3} />
      ) : !rows.length ? (
        <EmptyState
          title="还没有投稿"
          description="提交你的第一条班级史事建议吧。"
          action={
            <Link className="text-link" to="/submit">
              去提交草稿
            </Link>
          }
        />
      ) : (
        <>
          <div className="account-filter">
            <label>
              审核状态
              <Select
                aria-label="投稿审核状态"
                value={filter}
                onChange={(event) => setFilter(event.currentTarget.value)}
              >
                <option value="all">全部</option>
                {[...decisionLabels].map(([value, label]) => (
                  <option value={value} key={value}>
                    {label}
                  </option>
                ))}
              </Select>
            </label>
            <Link className="text-link" to="/submit">
              提交新稿件
            </Link>
          </div>
          {rows.filter(
            (row) => filter === "all" || (row.decision ?? "pending") === filter,
          ).length === 0 && <EmptyState title="没有符合条件的投稿" />}
          <ul className="account-submission-list" aria-label="我的投稿记录">
            {rows
              .filter(
                (row) =>
                  filter === "all" || (row.decision ?? "pending") === filter,
              )
              .map((row) => {
                const decision =
                  row.decision && decisionLabels.has(row.decision)
                    ? row.decision
                    : "pending";
                return (
                  <li key={row.id}>
                    <article className="account-submission">
                      <div className="account-submission-top">
                        <time dateTime={row.created_at ?? ""}>
                          {dateLabel(row.created_at)}
                        </time>
                        <span
                          className="account-decision"
                          data-decision={decision}
                        >
                          {decisionLabels.get(decision)}
                        </span>
                      </div>
                      <h3>{row.title}</h3>
                      <p>{excerpt(row.content)}</p>
                      <details className="account-submission-detail">
                        <summary>查看投稿详情</summary>
                        <p>{row.content || "未填写正文"}</p>
                        <p>审核结果：{decisionLabels.get(decision)}</p>
                      </details>
                      {row.decision_at && (
                        <small>结果更新于 {dateLabel(row.decision_at)}</small>
                      )}
                    </article>
                  </li>
                );
              })}
          </ul>
        </>
      )}
    </Panel>
  );
}

function OwnBiography() {
  const { snapshot, request } = useSession();
  const identity = snapshot.identity;
  const enabled = !!identity?.rosterVerified && identity.accessLevel >= 1;
  const query = useQuery({
    queryKey: ["account", "biography", identity?.id, snapshot.epoch],
    enabled: enabled && !!request,
    queryFn: ({ signal }) =>
      request!(
        "/api/biographies/me",
        z.object({ title: z.string(), status: z.string() }).nullable(),
        { signal },
      ),
  });
  return (
    <Panel heading="本人列传" description="查看本人列传的关联与编辑入口。">
      {!enabled ? (
        <p className="account-secondary">
          需要完成班级身份认证并具有 Lv.1 访问等级。
        </p>
      ) : query.isError ? (
        <ErrorState
          title="本人列传加载失败"
          onRetry={() => {
            void query.refetch();
          }}
        />
      ) : query.isLoading ? (
        <TablePageSkeleton rows={3} />
      ) : (
        <div className="account-setting-row">
          <span>
            <BookUser size={18} aria-hidden="true" />{" "}
            {query.data ? `已关联 · ${query.data.title}` : "尚未建立列传"}
          </span>
          <Button asChild variant="outline">
            <Link to="/editorial?tab=biography&own=1">
              {query.data ? "编辑本人列传" : "创建本人列传"}
            </Link>
          </Button>
        </div>
      )}
    </Panel>
  );
}

function PasswordForm({
  onSaved,
  onDirty,
}: {
  onSaved: () => void;
  onDirty: (dirty: boolean) => void;
}) {
  const { request, replaceCurrentToken } = useSession();
  const capabilities = useAuthCapabilities();
  const minPassword = capabilities?.passwordMinLength ?? 6,
    maxPassword = capabilities?.passwordMaxLength;
  const passwordWriteDisabled = capabilities?.passwordWriteEnabled === false;
  const unified = capabilities?.unifiedAuth === true;
  const [recentReady, setRecentReady] = useState(false);
  const validPassword = (value: string) =>
    Array.from(value).length >= minPassword &&
    (maxPassword == null || Array.from(value).length <= maxPassword);
  const operation = useLocalRequest();
  const [pending, setPending] = useState(false);
  const [valid, setValid] = useState(false);
  const [notice, setNotice] = useState<{
    text: string;
    error?: boolean;
  } | null>(null);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!request || passwordWriteDisabled || (unified && !recentReady)) return;
    const form = event.currentTarget;
    const controller = operation.begin();
    if (!controller) return;
    const data = new FormData(form);
    const currentPassword = String(data.get("currentPassword") ?? "");
    const newPassword = String(data.get("newPassword") ?? "");
    const confirmation = String(data.get("confirmation") ?? "");
    data.delete("currentPassword");
    data.delete("newPassword");
    data.delete("confirmation");
    setNotice(null);
    setPending(true);
    try {
      if (
        !currentPassword ||
        !validPassword(newPassword) ||
        newPassword !== confirmation ||
        currentPassword === newPassword
      ) {
        const text =
          newPassword !== confirmation
            ? "两次输入的新密码不一致。"
            : currentPassword === newPassword
              ? "新密码不能与当前密码相同。"
              : "请输入当前密码，新密码至少 " + minPassword + " 位。";
        setNotice({ text, error: true });
        return;
      }
      const saved = await request("/api/auth/password", savedPassword, {
        method: "PUT",
        signal: controller.signal,
        body: JSON.stringify({ currentPassword, newPassword }),
      });
      if (!controller.signal.aborted) {
        form.reset();
        setRecentReady(false);
        setValid(false);
        onDirty(false);
        replaceCurrentToken(saved.token);
        onSaved();
      }
    } catch (error) {
      if (!controller.signal.aborted)
        setNotice({ text: accountError(error, "password"), error: true });
    } finally {
      operation.end(controller);
      if (!controller.signal.aborted) setPending(false);
    }
  }
  return (
    <>
      {unified && !recentReady && request && !passwordWriteDisabled && (
        <Suspense fallback={<p role="status">正在加载…</p>}>
          <IdentityReauth
            purpose="credential_change"
            read={request}
            label="修改密码前身份确认"
            description="确认身份后再保存。"
            failureNotice="尚未确认，密码未修改。"
            confirmed={() => setRecentReady(true)}
            cancel={() => setRecentReady(false)}
          />
        </Suspense>
      )}
      <form
        className="account-form"
        method="post"
        onInput={(event) => {
          const data = new FormData(event.currentTarget);
          const old = String(data.get("currentPassword") ?? ""),
            next = String(data.get("newPassword") ?? ""),
            confirmation = String(data.get("confirmation") ?? "");
          onDirty(!!(old || next || confirmation));
          setValid(
            !!old &&
              validPassword(next) &&
              next === confirmation &&
              old !== next,
          );
        }}
        onSubmit={(event) => {
          void submit(event);
        }}
      >
        {passwordWriteDisabled && (
          <p role="status" className="account-secondary">
            当前密码管理暂不可用，现有密码仍可正常登录。
          </p>
        )}
        <fieldset
          disabled={
            pending ||
            !request ||
            passwordWriteDisabled ||
            (unified && !recentReady)
          }
        >
          <label>
            当前密码
            <PasswordInput
              name="currentPassword"
              aria-label="当前密码"
              autoComplete="current-password"
              required
            />
          </label>
          <label>
            新密码
            <PasswordInput
              name="newPassword"
              aria-label="新密码"
              autoComplete="new-password"
              minLength={minPassword}
              required
            />
          </label>
          <label>
            确认新密码
            <PasswordInput
              name="confirmation"
              aria-label="确认新密码"
              autoComplete="new-password"
              minLength={minPassword}
              required
            />
          </label>
          <Button
            type="submit"
            size="lg"
            disabled={
              !valid ||
              pending ||
              !request ||
              passwordWriteDisabled ||
              (unified && !recentReady)
            }
          >
            {pending ? "正在保存…" : "保存新密码"}
          </Button>
        </fieldset>
        {notice && (
          <p
            className="account-notice"
            role={notice.error ? "alert" : "status"}
          >
            {notice.text}
          </p>
        )}
      </form>
    </>
  );
}

function ClassIdentityPanel({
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
  const [recentReady, setRecentReady] = useState(false);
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
    if (!request || !identity?.rosterVerified || (unified && !recentReady))
      return;
    const form = event.currentTarget;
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
            ...(unified ? {} : { currentPassword }),
          }),
        },
      );
      if (!controller.signal.aborted) {
        form.reset();
        setConfirmUnbind(false);
        setRecentReady(false);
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
        if (unified) setRecentReady(false);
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
              disabled={pending}
            >
              解除班级身份绑定
            </Button>
          ) : (
            <div className="account-form">
              <p className="account-secondary">
                解除后将失去班级身份所派生的访问权限，原账户进入7天冷却；既有档案与委员会职务不会被删除。
              </p>
              {unified && !recentReady && request && (
                <Suspense fallback={<LoadingState label="正在加载身份确认" />}>
                  <IdentityReauth
                    purpose="credential_change"
                    read={request}
                    label="解绑身份确认"
                    description="身份确认后仍须明确点击确认解绑。"
                    failureNotice="身份确认未完成，尚未解绑。"
                    confirmed={() => setRecentReady(true)}
                    cancel={() => {
                      setConfirmUnbind(false);
                      setRecentReady(false);
                    }}
                  />
                </Suspense>
              )}
              {(!unified || recentReady) && (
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
                  <Button type="submit" disabled={pending}>
                    {pending ? "正在解绑…" : "确认解绑"}
                  </Button>{" "}
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => {
                      setConfirmUnbind(false);
                      setRecentReady(false);
                    }}
                    disabled={pending}
                  >
                    取消
                  </Button>
                </form>
              )}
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

const mcpDeviceInfo = z.object({
  scopes: z.array(z.string()),
  expires_at: z.number(),
  credential_ttl: z.number(),
});
const mcpCredentials = z.array(
  z.object({
    id: z.string(),
    scopes: z.string(),
    expires_at: z.number(),
    created_at: z.number().optional(),
    revoked_at: z.number().nullable(),
  }),
);

type McpCredential = z.infer<typeof mcpCredentials>[number];
type McpNotice = { text: string; error?: boolean };

const credentialTimeFormat = new Intl.DateTimeFormat("zh-CN", {
  dateStyle: "medium",
  timeStyle: "short",
});

function credentialTime(value: number) {
  const date = new Date(value * 1000);
  return Number.isNaN(date.getTime())
    ? "时间未知"
    : credentialTimeFormat.format(date);
}

function credentialScopes(value: string): string[] | null {
  try {
    const parsed: unknown = JSON.parse(value);
    const scopes = z.array(z.string()).safeParse(parsed);
    return scopes.success ? scopes.data : null;
  } catch {
    return null;
  }
}

// Labels describe the existing scope names, not additional granted rights.
const scopeLabels = new Map([
  ["identity:read", "查看账户身份"],
  ["identity:password", "账户密码操作"],
  ["users:create", "创建账户"],
  ["users:read", "读取账户"],
  ["users:role", "调整账户角色"],
  ["users:delete", "删除账户"],
  ["records:read", "读取史事"],
  ["records:create", "创建史事"],
  ["records:update", "编辑史事"],
  ["records:delete", "删除史事"],
  ["records:submit", "提交稿件"],
  ["records:review", "审核稿件"],
  ["editorial:read", "读取编纂栏目"],
  ["editorial:create", "创建编纂内容"],
  ["editorial:update", "编辑编纂内容"],
  ["editorial:delete", "删除编纂内容"],
  ["roster:read", "查看名册摘要"],
  ["roster:write", "名册管理"],
  ["characters:read", "读取人物"],
  ["characters:create", "新增人物"],
  ["characters:update", "编辑人物"],
  ["characters:delete", "删除人物"],
  ["materials:read", "读取投稿素材"],
  ["materials:create", "提交投稿素材"],
  ["materials:update", "编辑投稿素材"],
  ["materials:delete", "删除投稿素材"],
  ["materials:decision", "处理投稿素材"],
  ["comments:read", "读取评论"],
  ["comments:create", "发表评论"],
  ["comments:delete", "删除评论"],
  ["audit:read", "查看审计"],
  ["config:read", "读取配置"],
  ["config:update", "修改配置"],
  ["recruitment:read", "查看招募匿名编号与状态"],
  ["recruitment:review", "变更招募申请审核状态（不授予成员权限）"],
  ["recruitment:configure", "变更岗位招募状态"],
  ["rights:read", "查看受权办理的权利申请匿名状态"],
  ["rights:review", "受理及开始办理已授权权利申请"],
]);

function ScopeList({ scopes }: { scopes: string[] }) {
  return (
    <>
      <ul className="mcp-scope-list" aria-label="授权范围">
        {scopes.map((scope, index) => (
          <li key={index + ":" + scope}>{scopeLabels.get(scope) ?? scope}</li>
        ))}
      </ul>
      {scopes.some((scope) => scopeLabels.has(scope)) && (
        <details className="mcp-raw-scopes">
          <summary>查看权限标识</summary>
          <ul
            className="mcp-scope-list mcp-raw-scope-list"
            aria-label="原始权限标识"
          >
            {scopes.map((scope, index) => (
              <li key={index + ":" + scope}>{scope}</li>
            ))}
          </ul>
        </details>
      )}
    </>
  );
}

function CredentialRow({
  item,
  now,
  disabled,
  onRevoke,
  detail = false,
}: {
  item: McpCredential;
  now: number;
  disabled: boolean;
  onRevoke: (item: McpCredential) => void;
  detail?: boolean;
}) {
  const state =
    item.revoked_at !== null
      ? "已撤销"
      : item.expires_at <= now
        ? "已过期"
        : "有效";
  const scopes = credentialScopes(item.scopes);
  return (
    <li className="mcp-credential">
      <span className="mcp-credential-icon" aria-hidden="true">
        <KeyRound size={19} />
      </span>
      <div className="mcp-credential-body">
        <div className="mcp-credential-title">
          <strong>凭证 · {item.id.slice(-8)}</strong>
          <span className="mcp-status" data-active={state === "有效"}>
            {state}
          </span>
        </div>
        <p className="mcp-credential-meta">
          <Clock3 size={14} aria-hidden="true" /> 有效期至{" "}
          {credentialTime(item.expires_at)}
        </p>
        {item.created_at !== undefined && (
          <p className="mcp-credential-meta">
            创建于 {credentialTime(item.created_at)}
          </p>
        )}
        {item.revoked_at !== null && (
          <p className="mcp-credential-meta">
            撤销于 {credentialTime(item.revoked_at)}
          </p>
        )}
        {!detail && (
          <Link
            className="text-link"
            to={"/account?tab=apps&credential=" + encodeURIComponent(item.id)}
          >
            查看授权详情
          </Link>
        )}
        <div className="mcp-credential-controls">
          {scopes ? (
            <details className="mcp-scope-details" open={detail || undefined}>
              <summary>授权范围 · {scopes.length} 项</summary>
              <ScopeList scopes={scopes} />
            </details>
          ) : (
            <p className="mcp-credential-meta">授权范围无法读取</p>
          )}
          {state === "有效" && (
            <Button
              type="button"
              variant="ghost"
              className="mcp-revoke"
              disabled={disabled}
              aria-label={"撤销连接，凭证 " + item.id.slice(-8)}
              onClick={() => onRevoke(item)}
            >
              <Unlink2 size={16} aria-hidden="true" /> 撤销连接
            </Button>
          )}
        </div>
      </div>
    </li>
  );
}

function McpConnectionPanel({
  code,
  detailId,
}: {
  code: string | null;
  detailId?: string | undefined;
}) {
  const { snapshot, request } = useSession();
  const [approvalNotice, setApprovalNotice] = useState<McpNotice | null>(null);
  const [revokeNotice, setRevokeNotice] = useState<McpNotice | null>(null);
  const [selected, setSelected] = useState<McpCredential | null>(null);
  const credentialsHeading = useRef<HTMLHeadingElement>(null);
  const [pending, setPending] = useState(false);
  const [now, setNow] = useState(() => Date.now() / 1000);
  const validCode = code && /^[0-9a-f]{32}$/.test(code) ? code : null;
  const manage = code === "manage";
  const query = useQuery({
    queryKey: [
      "account",
      "mcp-device",
      snapshot.identity?.id,
      snapshot.epoch,
      validCode,
    ],
    enabled: !!request && !!validCode && !approvalNotice,
    retry: false,
    queryFn: ({ signal }) =>
      request!(`/api/mcp/device/${validCode}`, mcpDeviceInfo, { signal }),
  });
  const credentials = useQuery({
    queryKey: [
      "account",
      "mcp-credentials",
      snapshot.identity?.id,
      snapshot.epoch,
    ],
    enabled: !!request && (!!validCode || manage),
    retry: false,
    queryFn: ({ signal }) =>
      request!("/api/plugin-credentials", mcpCredentials, { signal }),
  });
  useEffect(() => {
    // The UI only needs to update when an actual deadline changes state.
    let next = query.data?.expires_at ?? Infinity;
    if (next <= now || approvalNotice) next = Infinity;
    for (const item of credentials.data ?? []) {
      if (item.revoked_at === null && item.expires_at > now)
        next = Math.min(next, item.expires_at);
    }
    if (!Number.isFinite(next)) return;
    const delay = Math.min(
      2_147_483_647,
      Math.max(0, (next - Date.now() / 1000) * 1000),
    );
    const timer = window.setTimeout(() => setNow(Date.now() / 1000), delay);
    return () => window.clearTimeout(timer);
  }, [approvalNotice, credentials.data, now, query.data?.expires_at]);
  if (!code) return null;

  const active =
    credentials.data?.filter(
      (item) => item.revoked_at === null && item.expires_at > now,
    ) ?? [];
  const inactive =
    credentials.data?.filter(
      (item) => item.revoked_at !== null || item.expires_at <= now,
    ) ?? [];
  const expired = query.data !== undefined && query.data.expires_at <= now;
  const invalid =
    !validCode ||
    expired ||
    (query.error instanceof ApiError &&
      [400, 403, 404, 410].includes(query.error.status));
  const status = manage
    ? credentials.isError
      ? "读取失败"
      : credentials.data
        ? active.length
          ? `${active.length} 项有效`
          : "尚未连接"
        : "读取中"
    : approvalNotice
      ? approvalNotice.error
        ? "授权失败"
        : "已确认"
      : invalid
        ? "申请无效"
        : query.isError
          ? "读取失败"
          : query.data
            ? "待确认"
            : "读取中";

  async function approve() {
    if (!request || !validCode || !query.data || pending) return;
    if (query.data.expires_at <= Date.now() / 1000) {
      setApprovalNotice({
        text: "连接申请已过期，请重新发起连接。",
        error: true,
      });
      return;
    }
    setPending(true);
    try {
      await request(
        `/api/mcp/device/${validCode}`,
        z.object({ approved: z.literal(true) }),
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ approve: true }),
        },
      );
      setApprovalNotice({ text: "已确认。请返回 ChatGPT 完成连接。" });
    } catch {
      setApprovalNotice({
        text: "连接确认失败，请重新发起连接。",
        error: true,
      });
    } finally {
      setPending(false);
    }
  }

  async function revoke() {
    if (!request || !selected || pending) return;
    setPending(true);
    setRevokeNotice(null);
    try {
      await request(
        `/api/plugin-credentials/${selected.id}`,
        z.object({ revoked: z.literal(true) }),
        { method: "DELETE" },
      );
      setSelected(null);
      setRevokeNotice({ text: "连接已撤销。该凭证不能再访问班史 MCP。" });
      await credentials.refetch();
      window.requestAnimationFrame(() =>
        credentialsHeading.current?.focus({ preventScroll: true }),
      );
    } catch {
      setRevokeNotice({
        text: "撤销失败，请重试或重新加载凭证。",
        error: true,
      });
    } finally {
      setPending(false);
    }
  }

  return (
    <Panel
      heading="连接班史 MCP"
      description="在 ChatGPT 使用当前账户查询或办理已授权的班史事务。"
      caption={
        <span
          className="mcp-status mcp-panel-status"
          data-active={
            manage
              ? !credentials.isError && active.length > 0
              : !!approvalNotice && !approvalNotice.error
          }
        >
          <Link2 size={14} aria-hidden="true" />
          {status}
        </span>
      }
    >
      <div className="mcp-panel-content">
        <div className="mcp-account-line">
          <span className="mcp-credential-icon">
            <UserRound size={19} aria-hidden="true" />
          </span>
          <div className="mcp-credential-body">
            <span className="mcp-label">连接账户</span>
            <strong>{snapshot.identity?.username}</strong>
          </div>
        </div>
        <div className="mcp-safety-note">
          <ShieldCheck size={20} aria-hidden="true" />
          <div>
            <strong>由你确认，权限不变</strong>
            <p>
              仅批准你在 ChatGPT
              主动发起的配对，不批准他人发来的链接。服务端仍检查角色、访问等级及资源所有权。
            </p>
          </div>
        </div>

        {!manage && (
          <section className="mcp-approval" aria-label="连接申请">
            <h3>本次连接申请</h3>
            {approvalNotice ? (
              <p
                className="account-notice mcp-feedback"
                role={approvalNotice.error ? "alert" : "status"}
              >
                {approvalNotice.text}
              </p>
            ) : invalid ? (
              <p role="alert" className="mcp-feedback mcp-feedback-error">
                <CircleAlert size={18} aria-hidden="true" />{" "}
                连接申请无效、过期或已使用。
              </p>
            ) : query.isError ? (
              <ErrorState
                title="连接申请读取失败"
                onRetry={() => void query.refetch()}
              />
            ) : query.data ? (
              <>
                <div>
                  <p className="mcp-label">授权范围</p>
                  <ScopeList scopes={query.data.scopes} />
                </div>
                <dl className="mcp-expiry">
                  <div>
                    <dt>申请有效期至</dt>
                    <dd>{credentialTime(query.data.expires_at)}</dd>
                  </div>
                  <div>
                    <dt>凭证有效期</dt>
                    <dd>{Math.ceil(query.data.credential_ttl / 60)} 分钟</dd>
                  </div>
                </dl>
                <Button
                  type="button"
                  disabled={pending || !request}
                  onClick={() => void approve()}
                >
                  <BadgeCheck size={17} aria-hidden="true" />
                  {pending ? "正在授权…" : "确认授权当前账户"}
                </Button>
              </>
            ) : (
              <LoadingState label="正在读取申请…" />
            )}
          </section>
        )}

        {(manage || validCode) && (
          <section
            className="mcp-connections"
            aria-labelledby="mcp-connections-heading"
          >
            <div className="mcp-section-heading">
              <h3
                id="mcp-connections-heading"
                ref={credentialsHeading}
                tabIndex={-1}
              >
                连接凭证
              </h3>
              {!manage && !credentials.isError && credentials.data && (
                <span className="mcp-label">{active.length} 项有效</span>
              )}
            </div>
            <p className="mcp-label">
              查看授权范围和有效期，也可以随时撤销不再使用的凭证。
            </p>
            {revokeNotice && !selected && (
              <p
                className="account-notice mcp-feedback"
                role={revokeNotice.error ? "alert" : "status"}
              >
                {revokeNotice.text}
              </p>
            )}
            {credentials.isError ? (
              <ErrorState
                title="凭证列表读取失败"
                onRetry={() => void credentials.refetch()}
              />
            ) : !credentials.data ? (
              <LoadingState label="正在读取凭证…" />
            ) : detailId ? (
              (() => {
                const item = credentials.data.find(
                  (row) => row.id === detailId,
                );
                return item ? (
                  <ul className="mcp-credential-list" aria-label="本人授权详情">
                    <CredentialRow
                      item={item}
                      detail
                      now={now}
                      disabled={pending}
                      onRevoke={setSelected}
                    />
                  </ul>
                ) : (
                  <EmptyState
                    title="未找到本人授权记录"
                    description="该记录不存在或当前账户无权查看。"
                  />
                );
              })()
            ) : (
              <>
                {active.length > 0 ? (
                  <ul className="mcp-credential-list" aria-label="有效凭证">
                    {active.map((item) => (
                      <CredentialRow
                        key={item.id}
                        item={item}
                        now={now}
                        disabled={pending}
                        onRevoke={(item) => {
                          setRevokeNotice(null);
                          setSelected(item);
                        }}
                      />
                    ))}
                  </ul>
                ) : (
                  <div className="mcp-empty">
                    <Link2 size={20} aria-hidden="true" />
                    <p>暂无有效连接。你可以在 ChatGPT 发起新的配对。</p>
                  </div>
                )}
                {inactive.length > 0 && (
                  <details className="mcp-history">
                    <summary>历史凭证 · {inactive.length} 项</summary>
                    <ul className="mcp-credential-list" aria-label="历史凭证">
                      {inactive.map((item) => (
                        <CredentialRow
                          key={item.id}
                          item={item}
                          now={now}
                          disabled={pending}
                          onRevoke={setSelected}
                        />
                      ))}
                    </ul>
                  </details>
                )}
              </>
            )}
          </section>
        )}
        {selected && (
          <Dialog
            open={true}
            onOpenChange={(open) => {
              if (!open && !pending) {
                setSelected(null);
                setRevokeNotice(null);
              }
            }}
            title="撤销此连接？"
            description={`凭证 · ${selected.id.slice(-8)} 将立即失效。其他连接与网站登录不会受到影响。`}
          >
            {revokeNotice && (
              <p role="alert" className="account-notice">
                {revokeNotice.text}
              </p>
            )}
            <div className="mcp-dialog-actions">
              <Button
                type="button"
                variant="outline"
                disabled={pending}
                onClick={() => {
                  setSelected(null);
                  setRevokeNotice(null);
                }}
              >
                取消
              </Button>
              <Button
                type="button"
                variant="destructive"
                className="mcp-confirm-revoke"
                disabled={pending}
                onClick={() => void revoke()}
              >
                {pending ? "正在撤销…" : "确认撤销"}
              </Button>
            </div>
          </Dialog>
        )}
      </div>
    </Panel>
  );
}

function SocialReturn() {
  const { restoreReturnedSession } = useSession();
  const [params, setParams] = useSearchParams();
  const [attempt, setAttempt] = useState(0);
  const [failed, setFailed] = useState(false);
  const restore = useRef(restoreReturnedSession);
  const finish = useRef(() => {});
  useEffect(() => {
    restore.current = restoreReturnedSession;
  }, [restoreReturnedSession]);
  useEffect(() => {
    finish.current = () => {
      const next = new URLSearchParams(params);
      next.delete("auth_return");
      setParams(next, { replace: true });
    };
  }, [params, setParams]);
  useEffect(() => {
    const controller = new AbortController();
    void restore.current(controller.signal).then(
      () => {
        if (!controller.signal.aborted) finish.current();
      },
      () => {
        if (!controller.signal.aborted) setFailed(true);
      },
    );
    return () => controller.abort();
  }, [attempt]);
  return (
    <section className="account-guard" aria-labelledby="social-return-title">
      <Breadcrumb current="个人事务中心" />
      <h1 id="social-return-title">确认登录状态</h1>
      {failed ? (
        <ErrorState
          title="未能确认登录状态"
          description="当前会话未获确认。请重试验证，或返回登录页重新认证。"
          onRetry={() => {
            setFailed(false);
            setAttempt((value) => value + 1);
          }}
          recovery={
            <Link to="/login?redirect=%2Faccount" className="text-link">
              返回登录
            </Link>
          }
        />
      ) : (
        <LoadingState label="正在确认账户会话…" />
      )}
    </section>
  );
}

export function AccountPage() {
  const { snapshot, signOut } = useSession();
  const { pathname, search, hash } = useLocation();
  const params = new URLSearchParams(search);
  const mcpLink = params.get("mcp_link") || "manage";
  const currentTab = params.get("tab");
  const selectedTab = params.has("mcp_link")
    ? "apps"
    : currentTab && accountTabs.includes(currentTab)
      ? currentTab
      : "overview";
  const showMobileList = !currentTab && !params.has("mcp_link");
  const [passwordOpen, setPasswordOpen] = useState(false);
  const [passwordSaved, setPasswordSaved] = useState(false);
  const [dirty, setDirty] = useState(false);
  const work = useRef<HTMLDivElement>(null);
  const blocker = useBlocker(
    ({ currentLocation, nextLocation }) =>
      dirty &&
      (currentLocation.pathname !== nextLocation.pathname ||
        currentLocation.search !== nextLocation.search),
  );
  useEffect(() => {
    if (blocker.state === "blocked") {
      if (window.confirm("尚有未提交的表单内容，确定离开？")) {
        setDirty(false);
        blocker.proceed();
      } else blocker.reset();
    }
  }, [blocker]);
  useEffect(() => {
    if (!dirty) return;
    const before = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    const onSignOut = (event: Event) => {
      if (!window.confirm("尚有未提交的表单内容，确定退出？"))
        event.preventDefault();
      else setDirty(false);
    };
    window.addEventListener("beforeunload", before);
    window.addEventListener("archive-editor-before-sign-out", onSignOut);
    return () => {
      window.removeEventListener("beforeunload", before);
      window.removeEventListener("archive-editor-before-sign-out", onSignOut);
    };
  }, [dirty]);
  useEffect(() => {
    document.title = "个人事务中心 · 15班史记";
  }, []);
  useEffect(() => {
    setDirty(false);
    setPasswordOpen(false);
    setPasswordSaved(false);
    if (!showMobileList) work.current?.focus({ preventScroll: true });
  }, [selectedTab, showMobileList]);
  if (params.get("auth_return") === "social") return <SocialReturn />;
  if (snapshot.status === "restoring") return <SettingsSkeleton />;
  const identity = snapshot.identity;
  if (!identity) {
    const current = pathname + search + hash;
    return (
      <section className="account-guard" aria-labelledby="account-title">
        <Breadcrumb current="个人事务中心" />
        <h1 id="account-title">账户</h1>
        <p>
          账户页需要登录。
          <Link
            className="text-link"
            to={`/login?redirect=${encodeURIComponent(current)}`}
          >
            登录账户
          </Link>
        </p>
      </section>
    );
  }
  function taskLink(tab: string) {
    return accountHref(tab, search);
  }
  const ticketDetail = selectedTab === "tickets" && params.has("ticket");
  const credentialId =
    selectedTab === "apps" && !params.has("mcp_link")
      ? params.get("credential")
      : null;
  const grantId =
    selectedTab === "apps" && !params.has("mcp_link")
      ? params.get("grant")
      : null;
  const appDetail = !!(credentialId || grantId);
  const activeLabel = ticketDetail
    ? "工单详情"
    : appDetail
      ? "授权详情"
      : accountLabel(selectedTab);
  const parentParams = new URLSearchParams(search);
  parentParams.delete("tab");
  parentParams.delete("ticket");
  parentParams.delete("mcp_link");
  parentParams.delete("credential");
  parentParams.delete("grant");
  const directoryHref =
    "/account" + (parentParams.size ? "?" + parentParams : "");
  function logout() {
    if (!window.confirm("退出当前账户？此浏览器的登录状态将结束。")) return;
    if (canSignOutWithUnsavedWork()) void signOut();
  }
  return (
    <section
      className="account-page account-center"
      aria-labelledby="account-title"
      data-mobile-directory={showMobileList}
      key={`${identity.id}:${snapshot.epoch}`}
    >
      <Breadcrumb
        mobileParentOnly={!showMobileList}
        parents={
          showMobileList
            ? []
            : [
                { label: "个人事务中心", to: directoryHref },
                ...(ticketDetail
                  ? [{ label: "我的工单", to: taskLink("tickets") }]
                  : appDetail
                    ? [{ label: "应用授权", to: taskLink("apps") }]
                    : []),
              ]
        }
        current={showMobileList ? "个人事务中心" : activeLabel}
      />
      <header className="account-center-heading">
        <p className="account-kicker" lang="en">
          ACCOUNT CENTER
        </p>
        <h1 id="account-title">
          {showMobileList ? "个人事务中心" : activeLabel}
        </h1>
      </header>
      <AccountShell
        identity={identity}
        selectedTab={selectedTab}
        directory={showMobileList}
        workRef={work}
        onSignOut={logout}
      >
        {selectedTab === "overview" ? (
          <>
            <div className="account-overview-profile">
              <AccountProfile identity={identity} />
              <dl className="account-profile-info">
                <div>
                  <dt>访问权限</dt>
                  <dd>
                    {permissionLabel(identity.role, identity.accessLevel)}
                  </dd>
                </div>
              </dl>
            </div>
            <Panel heading="常用事务" description="直接进入所需的办理工作区。">
              <ul className="account-quick-links">
                {isStaffRole(identity.role) && (
                  <li>
                    <Link to="/admin">
                      <LayoutDashboard size={18} aria-hidden="true" />
                      进入管理后台
                      <ChevronRight size={16} aria-hidden="true" />
                    </Link>
                  </li>
                )}
                <li>
                  <Link to={taskLink("tickets")}>
                    <BookUser size={18} aria-hidden="true" />
                    查看我的工单
                    <ChevronRight size={16} aria-hidden="true" />
                  </Link>
                </li>
                <li>
                  <Link to={taskLink("security")}>
                    <ShieldCheck size={18} aria-hidden="true" />
                    管理账户安全
                    <ChevronRight size={16} aria-hidden="true" />
                  </Link>
                </li>
                <li>
                  <Link to={taskLink("submissions")}>
                    <FileText size={18} aria-hidden="true" />
                    查看投稿
                    <ChevronRight size={16} aria-hidden="true" />
                  </Link>
                </li>
              </ul>
            </Panel>
          </>
        ) : selectedTab === "identity" ? (
          <>
            <ClassIdentityPanel onDirty={setDirty} />
            <OwnBiography />
          </>
        ) : selectedTab === "security" ? (
          <Suspense fallback={<LoadingState label="正在加载账户安全" />}>
            <SecurityWorkspace
              passwordPanel={
                <Panel
                  heading="登录凭证"
                  description="使用当前密码确认身份，保护账户安全。"
                >
                  <div className="account-setting-row">
                    <span>
                      <KeyRound size={18} aria-hidden="true" />
                      密码
                    </span>
                    <Button
                      variant="outline"
                      type="button"
                      onClick={() => {
                        setPasswordSaved(false);
                        setPasswordOpen(true);
                      }}
                    >
                      修改密码
                    </Button>
                  </div>
                  {passwordSaved && (
                    <p role="status" className="account-notice">
                      密码已更新。
                    </p>
                  )}

                  <Dialog
                    open={passwordOpen}
                    title="修改密码"
                    description="请输入当前密码并设置新密码。"
                    onOpenChange={(open) => {
                      if (
                        !open &&
                        dirty &&
                        !window.confirm("放弃未提交的密码修改？")
                      )
                        return;
                      setPasswordOpen(open);
                      if (!open) setDirty(false);
                    }}
                  >
                    {passwordOpen && (
                      <PasswordForm
                        onDirty={setDirty}
                        onSaved={() => {
                          setPasswordOpen(false);
                          setPasswordSaved(true);
                          setDirty(false);
                        }}
                      />
                    )}
                    <Button
                      type="button"
                      variant="ghost"
                      onClick={() => {
                        if (
                          !dirty ||
                          window.confirm("放弃未提交的密码修改？")
                        ) {
                          setPasswordOpen(false);
                          setDirty(false);
                        }
                      }}
                    >
                      取消
                    </Button>
                  </Dialog>
                </Panel>
              }
            />
          </Suspense>
        ) : selectedTab === "apps" ? (
          <>
            {!grantId && (
              <McpConnectionPanel
                key={mcpLink + String(credentialId)}
                code={mcpLink}
                detailId={credentialId ?? undefined}
              />
            )}
            {!credentialId && (
              <Suspense fallback={<LoadingState label="正在读取公开授权" />}>
                <PublicOAuthManagement
                  key={grantId ?? "list"}
                  detailId={grantId ?? undefined}
                />
              </Suspense>
            )}
          </>
        ) : selectedTab === "submissions" ? (
          <OwnSubmissions />
        ) : selectedTab === "applications" ? (
          <Suspense fallback={<LoadingState label="正在读取岗位申请" />}>
            <OwnApplications />
          </Suspense>
        ) : selectedTab === "tickets" ? (
          <Suspense fallback={<LoadingState label="正在读取我的工单" />}>
            <OwnTickets onDirtyChange={setDirty} />
          </Suspense>
        ) : (
          <>
            <Suspense fallback={<LoadingState label="正在读取通知" />}>
              <PublicationNotices />
            </Suspense>
            <Panel
              heading="其他事务消息"
              description="当前系统未提供跨事务的统一消息与已读状态，以下入口可查看服务端实际办理结果。"
            >
              <ul className="account-quick-links">
                {["submissions", "applications", "tickets"].map((tab) => (
                  <li key={tab}>
                    <Link to={taskLink(tab)}>
                      {accountLabel(tab)}
                      <ChevronRight size={16} aria-hidden="true" />
                    </Link>
                  </li>
                ))}
              </ul>
            </Panel>
          </>
        )}
        <span className="sr-only">{accountLabel(selectedTab)}工作区</span>
      </AccountShell>
    </section>
  );
}
