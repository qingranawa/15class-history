import { useEffect, useState, type FormEvent, type ReactNode } from "react";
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
} from "lucide-react";
import { Link, useLocation } from "react-router";
import { EmptyState, ErrorState } from "@/components/ui/states";
import {
  AccountPageSkeleton,
  TablePageSkeleton,
} from "@/components/ui/page-skeletons";
import { isStaffRole, permissionLabel, roleLabel } from "@/session/staff-roles";
import { useSession } from "@/session/session-context";
import { savedPassword, useMySubmissions } from "./account-data";
import { accountError } from "./account-errors";
import { useLocalRequest } from "./use-local-request";
import "./account.css";

import { Input } from "@/components/ui/controls";
import { PasswordInput } from "@/components/ui/password-input";

const decisionLabels = new Map([
  ["pending", "待处理"],
  ["accepted", "已采纳"],
  ["rejected", "未采纳"],
]);
const dateFormat = new Intl.DateTimeFormat("zh-CN", {
  year: "numeric",
  month: "numeric",
  day: "numeric",
});
const activationResponse = z.object({
  rosterVerified: z.literal(true),
});
const rosterIdentityResponse = z.object({
  rosterIdentity: z
    .object({ examNo: z.string(), legalName: z.string() })
    .nullable(),
});

function dateLabel(value: string | null | undefined) {
  if (!value) return "时间未知";
  const stamp = /^\d{4}-\d\d-\d\d[ T]\d\d:\d\d:\d\d$/.test(value)
    ? value.replace(" ", "T") + "Z"
    : value;
  const date = new Date(stamp);
  return Number.isNaN(date.getTime()) ? "时间未知" : dateFormat.format(date);
}

function excerpt(value: string | null | undefined) {
  const text = value?.replace(/\s+/g, " ").trim() ?? "";
  return text.length > 120 ? text.slice(0, 120) + "…" : text || "未填写正文";
}

function Panel({
  heading,
  description,
  children,
  caption,
}: {
  heading: string;
  description: string;
  children: ReactNode;
  caption?: ReactNode;
}) {
  const id = `personal-panel-${heading}`;
  return (
    <section className="account-panel" aria-labelledby={id}>
      <header>
        <div>
          <h2 id={id}>{heading}</h2>
          <p className="account-secondary">{description}</p>
        </div>
        {caption}
      </header>
      {children}
    </section>
  );
}

function OwnSubmissions() {
  const query = useMySubmissions();
  const rows =
    query.error instanceof ApiError &&
    [401, 403, 404].includes(query.error.status)
      ? undefined
      : query.data;
  return (
    <Panel
      heading="我的投稿"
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
        <ul className="account-submission-list" aria-label="我的投稿记录">
          {rows.map((row) => {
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
                    <span className="account-decision" data-decision={decision}>
                      {decisionLabels.get(decision)}
                    </span>
                  </div>
                  <h3>{row.title}</h3>
                  <p>{excerpt(row.content)}</p>
                  {row.decision_at && (
                    <small>结果更新于 {dateLabel(row.decision_at)}</small>
                  )}
                </article>
              </li>
            );
          })}
        </ul>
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

function PasswordForm({ onSaved }: { onSaved: () => void }) {
  const { request } = useSession();
  const operation = useLocalRequest();
  const [pending, setPending] = useState(false);
  const [notice, setNotice] = useState<{
    text: string;
    error?: boolean;
  } | null>(null);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!request) return;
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
    form.reset();
    setNotice(null);
    setPending(true);
    try {
      if (
        !currentPassword ||
        newPassword.length < 6 ||
        newPassword !== confirmation ||
        currentPassword === newPassword
      ) {
        const text =
          newPassword !== confirmation
            ? "两次输入的新密码不一致。"
            : currentPassword === newPassword
              ? "新密码不能与当前密码相同。"
              : "请输入当前密码，新密码至少 6 位。";
        setNotice({ text, error: true });
        return;
      }
      await request("/api/auth/password", savedPassword, {
        method: "PUT",
        signal: controller.signal,
        body: JSON.stringify({ currentPassword, newPassword }),
      });
      if (!controller.signal.aborted) onSaved();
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
      <form
        className="account-form"
        method="post"
        onSubmit={(event) => {
          void submit(event);
        }}
      >
        <fieldset disabled={pending || !request}>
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
              minLength={6}
              required
            />
          </label>
          <label>
            确认新密码
            <PasswordInput
              name="confirmation"
              aria-label="确认新密码"
              autoComplete="new-password"
              minLength={6}
              required
            />
          </label>
          <Button type="submit" size="lg">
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

function ClassIdentityPanel() {
  const { snapshot, request, retryRestore } = useSession();
  const operation = useLocalRequest();
  const [pending, setPending] = useState(false);
  const [notice, setNotice] = useState<{
    text: string;
    error?: boolean;
  } | null>(null);
  const identity = snapshot.identity;
  const rosterQuery = useQuery({
    queryKey: ["account", "roster-identity", identity?.id, snapshot.epoch],
    enabled: !!identity?.rosterVerified,
    queryFn: ({ signal }) => {
      return request!("/api/auth/roster/identity", rosterIdentityResponse, {
        signal,
      });
    },
  });

  async function activate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!request || snapshot.identity?.rosterVerified) return;
    const form = event.currentTarget;
    const controller = operation.begin();
    if (!controller) return;
    const data = new FormData(form);
    const examNo = String(data.get("examNo") ?? "").trim();
    const legalName = String(data.get("legalName") ?? "").trim();
    data.delete("examNo");
    data.delete("legalName");
    form.reset();
    setPending(true);
    setNotice(null);
    try {
      await request("/api/auth/roster/activate", activationResponse, {
        method: "POST",
        signal: controller.signal,
        body: JSON.stringify({ examNo, legalName }),
      });
      if (!controller.signal.aborted) retryRestore();
    } catch (error) {
      if (!controller.signal.aborted)
        setNotice({ text: accountError(error, "activation"), error: true });
    } finally {
      operation.end(controller);
      if (!controller.signal.aborted) setPending(false);
    }
  }

  return (
    <Panel
      heading="班级身份"
      description="绑定本人名册资料；状态由服务器核验并保存。"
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
        </div>
      ) : (
        <>
          <p className="account-secondary">班级身份：未激活</p>
          <form
            className="account-form"
            method="post"
            onSubmit={(event) => {
              void activate(event);
            }}
          >
            <fieldset disabled={pending || !request}>
              <label>
                姓名
                <Input
                  name="legalName"
                  autoComplete="off"
                  maxLength={80}
                  required
                />
              </label>
              <label>
                考号
                <Input
                  name="examNo"
                  inputMode="numeric"
                  autoComplete="off"
                  pattern="04242515(0[1-9]|[1-5][0-9]|60)"
                  maxLength={10}
                  required
                />
              </label>
              <p className="account-secondary">
                姓名和完整考号须与班级名册完全一致。
              </p>
              <Button type="submit" size="lg">
                {pending ? "正在核验…" : "激活班级身份"}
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
    revoked_at: z.number().nullable(),
  }),
);

function McpConnectionPanel({ code }: { code: string | null }) {
  const { snapshot, request } = useSession();
  const [notice, setNotice] = useState("");
  const [pending, setPending] = useState(false);
  const validCode = code && /^[0-9a-f]{32}$/.test(code) ? code : null;
  const query = useQuery({
    queryKey: [
      "account",
      "mcp-device",
      snapshot.identity?.id,
      snapshot.epoch,
      validCode,
    ],
    enabled: !!request && !!validCode && !notice,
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
    enabled: !!request && (!!validCode || code === "manage"),
    retry: false,
    queryFn: ({ signal }) =>
      request!("/api/plugin-credentials", mcpCredentials, { signal }),
  });
  if (!code) return null;
  return (
    <Panel
      heading="连接班史 MCP"
      description="仅允许为你亲自开启的班史 MCP 配对批准，不要批准他人发来的链接。"
    >
      <p>
        连接账户：{snapshot.identity?.username}
        。用途为在 ChatGPT 使用班史 MCP
        查询或执行你明确批准的业务操作。授权仅限以下范围，服务端会继续检查你的角色、访问等级和资源所有权。
      </p>
      {code === "manage" ? null : !validCode || query.isError ? (
        <p role="alert">连接申请无效、过期或已使用。</p>
      ) : query.data && !notice ? (
        <>
          <ul>
            {query.data.scopes.map((scope) => (
              <li key={scope}>{scope}</li>
            ))}
          </ul>
          <p>凭证有效期：{Math.ceil(query.data.credential_ttl / 60)} 分钟。</p>
          <Button
            type="button"
            disabled={pending}
            onClick={async () => {
              setPending(true);
              try {
                await request!(
                  `/api/mcp/device/${validCode}`,
                  z.object({ approved: z.literal(true) }),
                  {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ approve: true }),
                  },
                );
                setNotice("已确认。请返回 ChatGPT 完成连接。");
              } catch {
                setNotice("连接确认失败，请重新发起连接。");
              } finally {
                setPending(false);
              }
            }}
          >
            确认授权当前账户
          </Button>
        </>
      ) : !notice ? (
        <p>正在读取申请…</p>
      ) : null}
      {notice && <p role="status">{notice}</p>}
      <h3>撤销已有插件凭证</h3>
      {credentials.isError ? (
        <p role="alert">凭证列表读取失败。</p>
      ) : (
        credentials.data
          ?.filter(
            (item) =>
              item.revoked_at === null && item.expires_at > Date.now() / 1000,
          )
          .map((item) => (
            <div className="account-setting-row" key={item.id}>
              <span>
                有效期至{" "}
                {new Date(item.expires_at * 1000).toLocaleString("zh-CN")}
              </span>
              <Button
                type="button"
                variant="outline"
                disabled={pending}
                onClick={async () => {
                  setPending(true);
                  try {
                    await request!(
                      `/api/plugin-credentials/${item.id}`,
                      z.object({ revoked: z.literal(true) }),
                      { method: "DELETE" },
                    );
                    await credentials.refetch();
                  } catch {
                    setNotice("撤销失败，请重新加载。");
                  } finally {
                    setPending(false);
                  }
                }}
              >
                撤销连接
              </Button>
            </div>
          ))
      )}
    </Panel>
  );
}

export function AccountPage() {
  const { snapshot } = useSession();
  const { pathname, search, hash } = useLocation();
  const [passwordOpen, setPasswordOpen] = useState(false);
  const [passwordSaved, setPasswordSaved] = useState(false);
  useEffect(() => {
    document.title = "账户 · 15班史记";
  }, []);
  if (snapshot.status === "restoring") return <AccountPageSkeleton />;
  const identity = snapshot.identity;
  if (!identity) {
    const current = pathname + search + hash;
    return (
      <section className="account-guard" aria-labelledby="account-title">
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
  return (
    <section
      className="account-page"
      aria-labelledby="account-title"
      key={`${identity.id}:${snapshot.epoch}`}
    >
      <header className="account-header">
        <p className="account-kicker">个人档案</p>
        <h1 id="account-title">账户设置</h1>
        <p className="account-secondary">管理登录信息、班级身份与投稿记录。</p>
      </header>
      <div className="account-grid">
        <Panel heading="账户概览" description="当前登录账户与访问范围。">
          <dl className="account-info">
            <div>
              <dt>
                <UserRound size={18} /> 用户名
              </dt>
              <dd>{identity.username}</dd>
            </div>
            <div>
              <dt>
                <ShieldCheck size={18} /> 角色
              </dt>
              <dd>{roleLabel(identity.role)}</dd>
            </div>
            <div>
              <dt>访问权限</dt>
              <dd>{permissionLabel(identity.role, identity.accessLevel)}</dd>
            </div>
            <div>
              <dt>班级身份</dt>
              <dd>{identity.rosterVerified ? "已认证" : "未认证"}</dd>
            </div>
          </dl>
          {isStaffRole(identity.role) && (
            <Button asChild variant="outline">
              <Link to="/admin">进入管理后台</Link>
            </Button>
          )}
        </Panel>
        <McpConnectionPanel
          code={new URLSearchParams(search).get("mcp_link")}
        />
        <ClassIdentityPanel />
        <Panel
          heading="账户安全"
          description="使用当前密码确认身份，保护账户安全。"
        >
          <div className="account-setting-row">
            <span>
              <KeyRound size={18} aria-hidden="true" /> 密码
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
        </Panel>
        <OwnBiography />
        <OwnSubmissions />
      </div>
      <Dialog
        open={passwordOpen}
        title="修改密码"
        description="请输入当前密码并设置新密码。"
        onOpenChange={setPasswordOpen}
      >
        {passwordOpen && (
          <PasswordForm
            onSaved={() => {
              setPasswordOpen(false);
              setPasswordSaved(true);
            }}
          />
        )}
        <Button
          type="button"
          variant="ghost"
          onClick={() => setPasswordOpen(false)}
        >
          取消
        </Button>
      </Dialog>
    </section>
  );
}
