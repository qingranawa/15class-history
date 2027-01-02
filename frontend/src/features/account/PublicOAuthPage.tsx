import { Breadcrumb } from "@/components/shared/Breadcrumb";
import { lazy, Suspense, useEffect, useId, useState } from "react";
import { Link, useLocation } from "react-router";
import { ShieldCheck, Link2 } from "lucide-react";
import { z } from "zod";
import { Button } from "@/components/ui/button";
import { useSession } from "@/session/session-context";
import { ApiError } from "@/api/client";
import { LoadingState } from "@/components/ui/states";
import { publicOAuthCanonicalManagement } from "./return-url";
import { useLocalRequest } from "./use-local-request";
import { isNativeLoopbackCallback } from "./native-loopback";
import "./account.css";
import "./public-oauth.css";

const base = "/api/mcp/public";
const RecentAuthenticationForm = lazy(
  () => import("./security/RecentAuthenticationForm"),
);
const consentSchema = z.object({
  client_name: z.string(),
  scope: z.literal("history:guide"),
  expires_at: z.number().int(),
  redirect_origin: z.string(),
  self_registered: z.boolean().optional(),
  redirect_uri: z.string().optional(),
  recent_confirmation_required: z.boolean().optional(),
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
  self_registered: z.boolean().optional(),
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

export function PublicOAuthPage() {
  const { snapshot, request } = useSession();
  const { search } = useLocation();
  const id = requestId(search);
  const title = useId();
  const [consent, setConsent] = useState<Consent | null>(null);
  const loopback =
    consent?.self_registered === true &&
    !!consent.redirect_uri &&
    isNativeLoopbackCallback(consent.redirect_uri);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  const [pending, setPending] = useState(false);
  const [recentConfirmed, setRecentConfirmed] = useState(false);
  const [showReauth, setShowReauth] = useState(false);
  const operation = useLocalRequest();

  useEffect(() => {
    document.title = "连接智能体 · 15班史记";
  }, []);
  useEffect(() => {
    setConsent(null);
    setError("");
    setRecentConfirmed(false);
    setShowReauth(false);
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
    if (consent.recent_confirmation_required && !recentConfirmed) {
      setShowReauth(true);
      return;
    }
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
        (target.protocol !== "https:" &&
          !(
            target.protocol === "http:" &&
            loopback &&
            target.origin + target.pathname === consent.redirect_uri
          )) ||
        target.username ||
        target.password ||
        target.hash ||
        target.searchParams.has("access_token") ||
        target.searchParams.has("refresh_token") ||
        (consent.self_registered &&
          (!consent.redirect_uri ||
            target.origin + target.pathname !== consent.redirect_uri))
      )
        throw new Error("callback");
      if (!controller.signal.aborted) window.location.replace(target.href);
    } catch (cause) {
      if (!controller.signal.aborted) {
        if (cause instanceof ApiError && cause.code === "REAUTH_REQUIRED") {
          setRecentConfirmed(false);
          setShowReauth(true);
          setError("近期身份确认已失效，请重新确认后再决定是否授权。");
        } else setError("未能完成授权，请检查连接或返回原智能体 重新发起。");
      }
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
          <Breadcrumb
            parents={[{ label: "个人事务中心", to: "/account" }]}
            current="连接智能体"
          />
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
                {consent.self_registered && (
                  <div className="mcp-safety-note">
                    <div>
                      <strong>自助登记客户端 · 身份未经核验</strong>
                      <p>
                        请核对你主动接入的应用及回调地址，陌生或不一致的应用请选择拒绝。
                      </p>
                      <code>{consent.redirect_uri}</code>
                      {loopback && (
                        <p>
                          本机 HTTP 回环地址 ·
                          仅会返回当前设备。请确认客户端正在同一设备监听此端口；网站未核验本机监听程序的身份。电脑客户端应在电脑上完成授权，而非手机。
                        </p>
                      )}
                    </div>
                  </div>
                )}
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
                    {showReauth && request && (
                      <Suspense
                        fallback={<LoadingState label="正在加载身份确认" />}
                      >
                        <RecentAuthenticationForm
                          purpose="mcp_authorization"
                          read={request}
                          label="智能体连接身份确认"
                          description="确认身份不会自动授权，完成后仍需你明确同意或拒绝。"
                          failureNotice="身份确认未完成。授权尚未提交，请重新确认。"
                          confirmed={() => {
                            setRecentConfirmed(true);
                            setShowReauth(false);
                            setError("");
                          }}
                          cancel={() => {
                            setRecentConfirmed(false);
                            setShowReauth(false);
                          }}
                        />
                      </Suspense>
                    )}
                    {(consent.recent_confirmation_required || showReauth) &&
                      !recentConfirmed && (
                        <p className="account-secondary">
                          授权提交前需要近期身份确认；确认身份不会自动授权。
                        </p>
                      )}
                    <Button
                      disabled={pending || showReauth}
                      onClick={() => void resolve(true)}
                    >
                      同意并连接
                    </Button>
                    <Button
                      disabled={pending || showReauth}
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
      </section>
    </main>
  );
}

export function PublicOAuthManagement({
  detailId,
}: { detailId?: string | undefined } = {}) {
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
          查看接入与客户端自助登记
        </Link>
      </p>
      {enabled === false && (
        <p className="account-secondary">
          暂无登记客户端，暂不能新建连接；已有授权仍可在此撤销。
        </p>
      )}
      {grants === null && !error ? (
        <LoadingState label="正在读取公开授权" />
      ) : detailId &&
        grants &&
        !grants.some((grant) => grant.id === detailId) ? (
        <p className="account-secondary" role="status">
          未找到本人授权记录。该记录不存在或当前账户无权查看。
        </p>
      ) : grants?.length === 0 ? (
        <p className="account-secondary">暂无公开插件授权。</p>
      ) : (
        <ul className="mcp-credential-list">
          {grants
            ?.filter((grant) => !detailId || grant.id === detailId)
            .map((grant) => {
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
                      {grant.self_registered && (
                        <span className="account-secondary">自助登记</span>
                      )}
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
                    <p className="mcp-credential-meta">
                      授权范围：
                      {grant.scope === "history:guide"
                        ? "查看班史指南"
                        : grant.scope}
                    </p>
                    {!detailId && (
                      <Link
                        className="text-link"
                        to={
                          "/account?tab=apps&grant=" +
                          encodeURIComponent(grant.id)
                        }
                        preventScrollReset
                      >
                        查看授权详情
                      </Link>
                    )}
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
