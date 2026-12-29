import { useEffect, useId, useState, type FormEvent } from "react";
import { Link } from "react-router";
import { ArrowRight, Check, Copy, ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { FormField, Input } from "@/components/ui/controls";
import {
  InformationLayout,
  InformationSurface,
} from "../information/InformationLayout";
import { useLocalRequest } from "./use-local-request";
import { isNativeLoopbackCallback } from "./native-loopback";
import "./mcp-connect.css";

const endpoint = "https://history.qingran.vip/api/mcp/public";
type Registration = {
  client_id: string;
  redirect_uris: [string];
  scope: "history:guide";
  token_endpoint_auth_method: "none";
};
function validRegistration(value: unknown): value is Registration {
  if (typeof value !== "object" || value === null) return false;
  const row = value as Partial<Registration>;
  return (
    typeof row.client_id === "string" &&
    /^dcr_[0-9a-f]{64}$/.test(row.client_id) &&
    Array.isArray(row.redirect_uris) &&
    row.redirect_uris.length === 1 &&
    typeof row.redirect_uris[0] === "string" &&
    row.scope === "history:guide" &&
    row.token_endpoint_auth_method === "none"
  );
}

function CopyControl({ value, label }: { value: string; label: string }) {
  const [notice, setNotice] = useState("");
  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setNotice("已复制");
    } catch {
      setNotice("请选中文本手动复制");
    }
  }
  return (
    <div className="mcp-connect__copy">
      <Button type="button" variant="outline" onClick={() => void copy()}>
        {notice === "已复制" ? (
          <Check size={16} aria-hidden="true" />
        ) : (
          <Copy size={16} aria-hidden="true" />
        )}
        {label}
      </Button>
      <span role="status">{notice}</span>
    </div>
  );
}

export function PublicMcpInfoPage() {
  const title = useId();
  const [callback, setCallback] = useState("");
  const [result, setResult] = useState<Registration | null>(null);
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const operation = useLocalRequest();
  const local = isNativeLoopbackCallback(callback.trim());
  useEffect(() => {
    const previous = document.title;
    document.title = "Agent MCP 接入 · 15班史记";
    return () => {
      document.title = previous;
    };
  }, []);
  async function register(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const request = operation.begin();
    if (!request) return;
    setPending(true);
    setError("");
    setResult(null);
    try {
      const response = await fetch(endpoint + "/register", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "omit",
        signal: request.signal,
        body: JSON.stringify({
          redirect_uris: [callback.trim()],
          application_type: local ? "native" : "web",
          token_endpoint_auth_method: "none",
          grant_types: ["authorization_code", "refresh_token"],
          response_types: ["code"],
          scope: "history:guide",
        }),
      });
      if (!response.ok) {
        const body = await response.json().catch(() => null);
        throw new Error(
          response.status === 429
            ? "登记暂达上限，请稍后重试。"
            : response.status === 503
              ? "自助登记暂未启用，请稍后重试。"
              : body?.error === "invalid_redirect_uri"
                ? "回调须为固定公开 HTTPS 或本机 HTTP 回环（显式非80端口），且无查询、片段、通配符或编码。"
                : "暂无法登记客户端，请检查填写内容后重试。",
        );
      }
      const registration: unknown = await response.json();
      if (!validRegistration(registration))
        throw new Error("登记结果无效，请重试。");
      if (registration.redirect_uris[0] !== callback.trim())
        throw new Error("登记地址不一致，请重试。");
      if (!request.signal.aborted) setResult(registration);
    } catch (failure) {
      if (!request.signal.aborted)
        setError(
          failure instanceof Error && failure.message.length < 80
            ? failure.message
            : "连接暂不可用，请稍后重试。",
        );
    } finally {
      operation.end(request);
      if (!request.signal.aborted) setPending(false);
    }
  }
  return (
    <InformationLayout page="mcp">
      <div className="mcp-connect">
        <header
          className="editorial-info__header mcp-connect__heading"
          aria-labelledby={title}
        >
          <p className="editorial-info__eyebrow">15班史记 · 开放接口</p>
          <h1 id={title}>Agent MCP 接入</h1>
          <p className="editorial-info__lead">
            以标准远程 MCP
            连接你的智能体，在班史网站授权后，查阅公开编纂规范、投稿指南与业务入口。
          </p>
          <Button asChild variant="outline" className="mcp-connect__guide">
            <Link to="/guide#agent-mcp">
              阅读详细接入指南 <ArrowRight size={16} aria-hidden="true" />
            </Link>
          </Button>
        </header>
        <InformationSurface
          as="section"
          className="mcp-connect__endpoint"
          aria-labelledby="mcp-endpoint-heading"
        >
          <div>
            <p className="mcp-connect__caption">SERVER ADDRESS</p>
            <h2 id="mcp-endpoint-heading">MCP 服务器地址</h2>
            <code>
              https://history.qingran.vip
              <wbr />
              /api/mcp/public
            </code>
          </div>
          <CopyControl value={endpoint} label="复制地址" />
        </InformationSurface>
        <div className="mcp-connect__columns">
          <section
            className="mcp-connect__steps"
            aria-labelledby="mcp-steps-heading"
          >
            <h2 id="mcp-steps-heading">三步完成接入</h2>
            <ol className="editorial-info__steps">
              <li>
                <div>
                  <h3>添加服务器</h3>
                  <p>
                    在支持远程 MCP 的客户端中粘贴上方地址，使用 OAuth 授权码与
                    PKCE S256。
                  </p>
                </div>
              </li>
              <li>
                <div>
                  <h3>登记客户端</h3>
                  <p>
                    支持 DCR 的客户端可自动登记；需要手工配置 Client ID
                    时，使用自助登记表单。
                  </p>
                </div>
              </li>
              <li>
                <div>
                  <h3>确认授权</h3>
                  <p>
                    客户端发起连接后，在班史网站登录、核对回调域名并同意。随后返回客户端。
                  </p>
                </div>
              </li>
            </ol>
          </section>
          <InformationSurface
            className="mcp-connect__register"
            aria-labelledby="mcp-register-heading"
          >
            <h2 id="mcp-register-heading">自助登记客户端</h2>
            <p>
              如果客户端要求预填 Client ID，可登记它实际提供的固定公开 HTTPS
              或本机 HTTP 回环地址。无需联系管理员，也无需填写班史账户、密码或
              Token。
            </p>
            <form onSubmit={(event) => void register(event)}>
              <FormField label="客户端回调地址">
                <Input
                  type="url"
                  required
                  maxLength={1024}
                  value={callback}
                  disabled={pending}
                  placeholder="https://agent.example.com/oauth/callback"
                  onChange={(event) => {
                    setCallback(event.target.value);
                    setResult(null);
                    setError("");
                  }}
                />
              </FormField>
              <p className="mcp-connect__caption">
                公开 HTTPS 回调不接受非标准端口。本机客户端可用
                http://localhost:端口/路径、127.0.0.1 或
                [::1]，必须填写精确端口与路径；不支持通配符、查询参数或片段。
              </p>
              {local && (
                <p className="mcp-connect__caption" role="status">
                  本机回环 · 请在运行 MCP
                  客户端的同一设备上打开授权页面；手机上的 localhost
                  指向手机，不会返回电脑。
                </p>
              )}
              <Button type="submit" disabled={pending}>
                {pending ? "正在登记…" : "登记并获取 Client ID"}
                <ArrowRight size={16} aria-hidden="true" />
              </Button>
              {error && (
                <p role="alert" className="mcp-connect__error">
                  {error}
                </p>
              )}
              {result && (
                <div className="mcp-connect__result" role="status">
                  <strong>登记完成 · 尚未授权</strong>
                  <span className="mcp-connect__caption">
                    Client ID（公开标识）
                  </span>
                  <code>{result.client_id}</code>
                  <CopyControl
                    value={result.client_id}
                    label="复制 Client ID"
                  />
                  <p>
                    在客户端填入此 ID、相同的回调地址及权限范围{" "}
                    <code>{result.scope}</code>，从客户端发起授权。
                    {local && " 使用原登记端口及路径，在同一设备完成授权。"}
                  </p>
                </div>
              )}
            </form>
          </InformationSurface>
        </div>
        <section
          className="mcp-connect__trust"
          aria-labelledby="mcp-trust-heading"
        >
          <div className="mcp-connect__trust-heading">
            <ShieldCheck aria-hidden="true" size={24} />
            <h2 id="mcp-trust-heading">授权范围与安全边界</h2>
          </div>
          <p>
            仅提供八项公开、只读工具。自助登记不核验客户端身份，也不授予权限；每次连接均由你在班史网站确认。史料正文、名册及个人信息不向公开智能体传输。
          </p>
          <p>
            单次授权最长七日，可随时撤销。无需将班史密码、个人令牌或私有 MCP
            凭证交给智能体。
          </p>
          <div className="mcp-connect__links">
            <Button asChild variant="outline" className="mcp-connect__manage">
              <Link to="/account">
                管理已有授权 <ArrowRight size={16} aria-hidden="true" />
              </Link>
            </Button>
            <Link className="text-link" to="/guide">
              查看班史指南
            </Link>
          </div>
        </section>
      </div>
    </InformationLayout>
  );
}
