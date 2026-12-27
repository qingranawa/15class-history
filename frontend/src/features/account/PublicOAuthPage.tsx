import { useEffect, useId, useState } from "react";
import { Link, useLocation } from "react-router";
import { ShieldCheck, Link2 } from "lucide-react";
import { z } from "zod";
import { Button } from "@/components/ui/button";
import { useSession } from "@/session/session-context";
import { ApiError } from "@/api/client";
import { LoadingState } from "@/components/ui/states";
import { publicOAuthCanonicalManagement } from "./return-url";
import { useLocalRequest } from "./use-local-request";
import "./account.css";
import "./public-oauth.css";

const base = "/api/mcp/public";
const consentSchema = z.object({
  client_name: z.string(),
  scope: z.literal("history:guide"),
  expires_at: z.number().int(),
  redirect_origin: z.string(),
});
const callbackSchema = z.object({ redirect: z.string() });
const grantSchema = z.object({
  id: z.string(),
  client_name: z.string(),
  scope: z.literal("history:guide"),
  created_at: z.number().int(),
  expires_at: z.number().int(),
  updated_at: z.number().int(),
  revoked: z.boolean(),
  client_available: z.boolean(),
});
const grantsSchema = z.object({
  enabled: z.boolean(),
  grants: z.array(grantSchema),
});
const revokeSchema = z.object({ revoked: z.literal(true) });
type Consent = z.infer<typeof consentSchema>;
type Grant = z.infer<typeof grantSchema>;

function requestId(search: string) {
  const p = new URLSearchParams(search);
  const id = p.get("request");
  return Array.from(p.keys()).length === 1 && id && /^[0-9a-f]{64}$/.test(id)
    ? id
    : null;
}

// Both routes share their lazily loaded authorization module.
export function PublicMcpRoute() {
  const { pathname } = useLocation();
  return /^\/mcp-connect\/*$/.test(pathname) ? (
    <PublicMcpInfoPage />
  ) : (
    <PublicOAuthPage />
  );
}

// Public discovery/registration instructions contain no account or archive data.
export function PublicMcpInfoPage() {
  const title = useId();
  useEffect(() => {
    document.title = "Agent MCP 接入 · 15班史记";
  }, []);
  return (
    <div className="oauth-authorization account-page">
      <section className="account-panel oauth-card" aria-labelledby={title}>
        <div className="oauth-brand-icon">
          <Link2 aria-hidden="true" />
        </div>
        <header className="oauth-heading">
          <p className="account-kicker">15班史记 · 开放接口</p>
          <h1 id={title}>Agent MCP 接入</h1>
          <p className="account-secondary">
            通过标准远程 MCP 使用经授权的班史公开服务。
          </p>
        </header>
        <div className="oauth-action-group">
          <strong>MCP 服务器地址</strong>
          <code className="mcp-safety-note">
            https://history.qingran.vip/api/mcp/public
          </code>
          <h2>已登记的客户端</h2>
          <ol className="oauth-permissions">
            <li>配置支持 OAuth 2.1 授权码与 PKCE S256 的 Agent 客户端。</li>
            <li>
              使用班史管理员提供的公开 Client ID、已登记的精确 HTTPS
              回调，以及权限范围 <code>history:guide</code>。
            </li>
            <li>
              客户端通过 MCP
              服务器发起授权；在班史网站登录并明确同意后返回原客户端。
            </li>
          </ol>
          <h2>登记新的客户端</h2>
          <p>
            请通过班史编委会官方联系方式提供客户端名称、实际 HTTPS
            回调地址及是否支持预先登记的 Client
            ID。核验回调归属后，管理员会提供接入配置。
          </p>
          <p className="account-secondary">
            暂不支持 DCR/CIMD 自动注册及任意回调；仅提供固定登记客户端的 OAuth
            接入。不需要向班史管理员提交账号密码、Token、个人资料或史料。
          </p>
          <Button asChild>
            <Link to="/contribute">查看官方联系方式并申请登记</Link>
          </Button>
          <div className="oauth-actions">
            <Button asChild variant="outline">
              <Link to="/account">管理已有授权</Link>
            </Button>
            <Button asChild variant="outline">
              <Link to="/guide">查看班史指南</Link>
            </Button>
          </div>
        </div>
        <Link className="text-link" to="/">
          返回班史网站
        </Link>
      </section>
    </div>
  );
}
export function PublicOAuthPage() {
  const { snapshot, request } = useSession();
  const { search } = useLocation();
  const id = requestId(search);
  const title = useId();
  const [consent, setConsent] = useState<Consent | null>(null);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  const [pending, setPending] = useState(false);
  const operation = useLocalRequest();

  useEffect(() => {
    document.title = "连接智能体 · 15班史记";
  }, []);
  useEffect(() => {
    setConsent(null);
    setError("");
    if (!request || !id) return;
    const controller = new AbortController();
    void request(base + "/consent/" + id, consentSchema, {
      signal: controller.signal,
    })
      .then((value) => {
        if (!controller.signal.aborted) setConsent(value);
      })
      .catch(() => {
        if (!controller.signal.aborted)
          setError("授权请求不可用或已过期，请返回原智能体 重新发起。");
      });
    return () => controller.abort();
  }, [request, id, retry]);

  async function resolve(approve: boolean) {
    if (!request || !id || !consent) return;
    const controller = operation.begin();
    if (!controller) return;
    setPending(true);
    setError("");
    try {
      const result = await request(base + "/consent/" + id, callbackSchema, {
        method: "POST",
        body: JSON.stringify({ approve }),
        signal: controller.signal,
      });
      const target = new URL(result.redirect);
      if (
        target.origin !== consent.redirect_origin ||
        target.protocol !== "https:" ||
        target.username ||
        target.password ||
        target.hash ||
        target.searchParams.has("access_token") ||
        target.searchParams.has("refresh_token")
      )
        throw new Error("callback");
      if (!controller.signal.aborted) window.location.replace(target.href);
    } catch {
      if (!controller.signal.aborted)
        setError("未能完成授权，请检查连接或返回原智能体 重新发起。");
    } finally {
      operation.end(controller);
      if (!controller.signal.aborted) setPending(false);
    }
  }

  const login =
    "/login?redirect=" + encodeURIComponent("/authorize-agent?request=" + id);
  return (
    <main className="oauth-authorization account-page">
      <section className="account-panel oauth-card" aria-labelledby={title}>
        <div className="oauth-brand-icon">
          <Link2 aria-hidden="true" />
        </div>
        <header className="oauth-heading">
          <p className="account-kicker">15班史记 · 官方授权</p>
          <h1 id={title}>连接智能体</h1>
          <p className="account-secondary">确认此应用可以使用哪些班史服务。</p>
        </header>
        {!id ? (
          <p role="alert">授权链接无效，请返回原智能体 重新发起。</p>
        ) : snapshot.status === "restoring" ? (
          <LoadingState label="正在确认登录状态" />
        ) : snapshot.status !== "authenticated" ? (
          <div className="oauth-action-group">
            <p>请先登录班史账户。登录后会回到此页面，由你决定是否授权。</p>
            <Button asChild>
              <Link to={login}>登录班史网站</Link>
            </Button>
          </div>
        ) : (
          <div className="oauth-action-group">
            <p className="oauth-account">
              <ShieldCheck aria-hidden="true" size={20} /> 当前登录账户：
              <strong>{snapshot.identity?.username}</strong>
            </p>
            {consent ? (
              <>
                <p className="oauth-account">
                  申请连接的客户端：<strong>{consent.client_name}</strong>
                </p>
                <div className="mcp-safety-note">
                  <ShieldCheck aria-hidden="true" size={20} />
                  <div>
                    <strong>允许的范围</strong>
                    <ul className="oauth-permissions">
                      <li>
                        读取连接是否有效、公开使用指南、编纂原则、分类规则、投稿流程及匿名的公开档案数量区间。
                      </li>
                      <li>打开班史网站的安全业务入口。</li>
                    </ul>
                    <p>
                      不会向智能体
                      提供个人身份、史料正文、考号、密码、名册或私有档案。不会代你修改数据。授权最长有效七日，可在账户设置中撤销。
                    </p>
                  </div>
                </div>
                <p className="account-secondary">
                  确认后将返回：{consent.redirect_origin}
                </p>
                {Date.now() / 1000 >= consent.expires_at ? (
                  <p role="alert">授权请求已过期，请重新发起。</p>
                ) : (
                  <div className="oauth-actions">
                    <Button
                      disabled={pending}
                      onClick={() => void resolve(true)}
                    >
                      同意并连接
                    </Button>
                    <Button
                      disabled={pending}
                      variant="outline"
                      onClick={() => void resolve(false)}
                    >
                      拒绝授权
                    </Button>
                  </div>
                )}
              </>
            ) : error ? (
              <Button variant="outline" onClick={() => setRetry((n) => n + 1)}>
                重试
              </Button>
            ) : (
              <LoadingState label="正在读取授权请求" />
            )}
            {error && (
              <p role="alert" className="account-notice">
                {error}
              </p>
            )}
          </div>
        )}
        <Link className="text-link" to="/account">
          返回账户设置
        </Link>
      </section>
    </main>
  );
}

export function PublicOAuthManagement() {
  const { request, snapshot } = useSession();
  const [grants, setGrants] = useState<Grant[] | null>(null);
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [refresh, setRefresh] = useState(0);
  const [selected, setSelected] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const heading = useId();
  const canonicalManagement =
    typeof window === "undefined"
      ? null
      : publicOAuthCanonicalManagement(window.location.hostname);
  const operation = useLocalRequest();

  useEffect(() => {
    setGrants(null);
    setEnabled(null);
    setError("");
    setSelected(null);
    setNotice("");
    if (!request || canonicalManagement) return;
    const controller = new AbortController();
    void request(base + "/grants", grantsSchema, { signal: controller.signal })
      .then((value) => {
        if (!controller.signal.aborted) {
          setGrants(value.grants);
          setEnabled(value.enabled);
        }
      })
      .catch((e) => {
        if (!controller.signal.aborted)
          setError(
            e instanceof ApiError && e.status === 503
              ? "公开插件尚未启用。"
              : "无法读取授权，请重试。",
          );
      });
    return () => controller.abort();
  }, [request, refresh, canonicalManagement]);

  async function revoke(id: string) {
    if (!request || selected !== id) return;
    const controller = operation.begin();
    if (!controller) return;
    setPending(true);
    setNotice("");
    setError("");
    try {
      await request(base + "/grants/" + id, revokeSchema, {
        method: "DELETE",
        signal: controller.signal,
      });
      if (!controller.signal.aborted) {
        setGrants(
          (items) =>
            items?.map((item) =>
              item.id === id ? { ...item, revoked: true } : item,
            ) ?? null,
        );
        setSelected(null);
        setNotice("授权已撤销；旧令牌不再有效。");
      }
    } catch {
      if (!controller.signal.aborted)
        setError("无法确认撤销结果，请刷新核实。");
    } finally {
      operation.end(controller);
      if (!controller.signal.aborted) setPending(false);
    }
  }
  if (snapshot.status !== "authenticated") return null;
  if (canonicalManagement)
    return (
      <section
        className="account-panel oauth-management"
        aria-labelledby={heading}
      >
        <header>
          <div>
            <h2 id={heading}>公开智能体授权</h2>
            <p className="account-secondary">
              请在班史官方主站单独登录并管理公开智能体授权。当前备用域名的登录令牌不会跨域转交。
            </p>
          </div>
        </header>
        <Button asChild variant="outline">
          <a href={canonicalManagement} rel="noreferrer">
            前往官方主站账户设置
          </a>
        </Button>
      </section>
    );

  const date = (stamp: number) =>
    new Date(stamp * 1000).toLocaleString("zh-CN");
  return (
    <section
      className="account-panel oauth-management"
      aria-labelledby={heading}
    >
      <header>
        <div>
          <h2 id={heading}>公开智能体授权</h2>
          <p className="account-secondary">
            独立于原班史 MCP 设备凭证，查看并撤销已授权连接。
          </p>
        </div>
      </header>
      {error && (
        <div role="alert">
          <p className="account-secondary">{error}</p>
          <Button
            variant="outline"
            size="sm"
            onClick={() => setRefresh((n) => n + 1)}
          >
            重试
          </Button>
        </div>
      )}
      {notice && <p role="status">{notice}</p>}
      <p>
        <Link className="text-link" to="/mcp-connect">
          查看安装与客户端登记说明
        </Link>
      </p>
      {enabled === false && (
        <p className="account-secondary">
          暂无登记客户端，暂不能新建连接；已有授权仍可在此撤销。
        </p>
      )}
      {grants === null && !error ? (
        <LoadingState label="正在读取公开授权" />
      ) : grants?.length === 0 ? (
        <p className="account-secondary">暂无公开插件授权。</p>
      ) : (
        <ul className="mcp-credential-list">
          {grants?.map((grant) => {
            const active =
              !grant.revoked &&
              grant.expires_at > Date.now() / 1000 &&
              grant.client_available;
            return (
              <li className="mcp-credential" key={grant.id}>
                <div className="mcp-credential-icon">
                  <Link2 aria-hidden="true" />
                </div>
                <div className="mcp-credential-body">
                  <div className="mcp-credential-title">
                    <strong>{grant.client_name}</strong>
                    <span className="mcp-status" data-active={active}>
                      {grant.revoked
                        ? "已撤销"
                        : active
                          ? "已授权"
                          : !grant.client_available
                            ? "客户端已停用"
                            : "已过期"}
                    </span>
                  </div>
                  <p className="mcp-credential-meta">
                    授权时间：{date(grant.created_at)} · 到期时间：
                    {date(grant.expires_at)}
                  </p>
                  {!grant.revoked &&
                    grant.expires_at > Date.now() / 1000 &&
                    (selected === grant.id ? (
                      <div className="oauth-actions">
                        <Button
                          variant="destructive"
                          disabled={pending}
                          onClick={() => void revoke(grant.id)}
                        >
                          确认撤销
                        </Button>
                        <Button
                          variant="outline"
                          disabled={pending}
                          onClick={() => setSelected(null)}
                        >
                          取消
                        </Button>
                      </div>
                    ) : (
                      <Button
                        className="oauth-revoke"
                        variant="outline"
                        disabled={pending}
                        onClick={() => setSelected(grant.id)}
                      >
                        撤销授权
                      </Button>
                    ))}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
