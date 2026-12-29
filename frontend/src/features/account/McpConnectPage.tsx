import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { Link } from "react-router";
import { ArrowRight, Check, Copy, ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { FormField, Input } from "@/components/ui/controls";
import {
  InformationLayout,
  InformationSurface,
} from "../information/InformationLayout";
import { useLocalRequest } from "./use-local-request";
import { publicMcpCallbackKind } from "./public-mcp-callback";
import "./mcp-connect.css";

const endpoint = "https://history.qingran.vip/api/mcp/public";
const scope = "history:guide";
const invalidCallback =
  "回调须为固定公开 HTTPS 或本机 HTTP 回环（显式非80端口），且无查询、片段、通配符或编码。";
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
  useEffect(() => setNotice(""), [value]);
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
  const [submitted, setSubmitted] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const helpId = useId();
  const validationId = useId();
  const [result, setResult] = useState<Registration | null>(null);
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const operation = useLocalRequest();
  const kind = publicMcpCallbackKind(callback.trim());
  const local = kind === "native";
  const validation = callback.trim()
    ? kind
      ? ""
      : invalidCallback
    : submitted
      ? "请填写客户端实际提供的完整回调地址。"
      : "";
  useEffect(() => {
    const previous = document.title;
    document.title = "Agent MCP 接入 · 15班史记";
    return () => {
      document.title = previous;
    };
  }, []);
  async function register(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSubmitted(true);
    if (!kind) {
      input.current?.focus();
      return;
    }
    const registeredCallback = callback.trim();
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
          redirect_uris: [registeredCallback],
          application_type: kind,
          token_endpoint_auth_method: "none",
          grant_types: ["authorization_code", "refresh_token"],
          response_types: ["code"],
          scope,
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
                ? invalidCallback
                : "暂无法登记客户端，请检查填写内容后重试。",
        );
      }
      const registration: unknown = await response.json();
      if (!validRegistration(registration))
        throw new Error("登记结果无效，请重试。");
      if (registration.redirect_uris[0] !== registeredCallback)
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
            连接兼容远程 MCP 的客户端，在班史网站授权后查阅公开指南与编纂规范。
          </p>
          <Link className="text-link mcp-connect__guide" to="/guide#agent-mcp">
            阅读详细接入指南 <ArrowRight size={16} aria-hidden="true" />
          </Link>
        </header>
        <InformationSurface
          as="section"
          className="mcp-connect__endpoint"
          aria-labelledby="mcp-endpoint-heading"
        >
          <div>
            <p className="mcp-connect__caption">STREAMABLE HTTP</p>
            <h2 id="mcp-endpoint-heading">MCP 服务器地址</h2>
            <code>
              https://history.qingran.vip
              <wbr />
              /api/mcp/public
            </code>
          </div>
          <CopyControl value={endpoint} label="复制地址" />
        </InformationSurface>
        <section
          className="mcp-connect__paths"
          aria-labelledby="mcp-path-heading"
        >
          <h2 id="mcp-path-heading">选择接入方式</h2>
          <div className="mcp-connect__path-grid">
            <div>
              <h3>自动登记（DCR）</h3>
              <p>
                支持动态登记的客户端，填入服务器地址并连接即可。它会自动发现
                OAuth 元数据，无需填写表单。
              </p>
            </div>
            <div>
              <h3>手工登记（Client ID）</h3>
              <p>
                客户端要求 Client ID
                时，先登记它提供的真实回调，再返回客户端发起授权。
              </p>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="mcp-connect__jump"
                disabled={pending}
                onClick={() => input.current?.focus()}
              >
                填写登记表单
              </Button>
            </div>
          </div>
        </section>
        <div className="mcp-connect__columns">
          <InformationSurface
            className="mcp-connect__register"
            aria-labelledby="mcp-register-heading"
          >
            <h2 id="mcp-register-heading">自助登记客户端</h2>
            <p>
              无需班史账户、密码、令牌或 Client
              Secret。请从客户端复制完整回调地址，不要自行猜测。
            </p>
            <form noValidate onSubmit={(event) => void register(event)}>
              <FormField label="客户端回调地址">
                <Input
                  ref={input}
                  type="url"
                  required
                  maxLength={1024}
                  autoComplete="off"
                  spellCheck={false}
                  inputMode="url"
                  value={callback}
                  disabled={pending}
                  aria-invalid={!!validation}
                  aria-describedby={`${helpId}${validation ? " " + validationId : ""}`}
                  placeholder="http://localhost:8787/callback"
                  onChange={(event) => {
                    setCallback(event.target.value);
                    setSubmitted(false);
                    setResult(null);
                    setError("");
                  }}
                />
              </FormField>
              <div id={helpId} className="mcp-connect__field-help">
                <p>
                  <strong>本机原生客户端：</strong>
                  <code>http://localhost:8787/callback</code>（仅示例），或
                  127.0.0.1、[::1]，须使用客户端的精确非80端口及路径。
                </p>
                <p>
                  <strong>其他客户端：</strong>使用固定公开 HTTPS
                  地址，不带非标准端口、查询、片段或通配符。
                </p>
              </div>
              {validation && (
                <p
                  id={validationId}
                  role={submitted ? "alert" : undefined}
                  className="mcp-connect__error"
                >
                  {validation}
                </p>
              )}
              {kind === "web" && (
                <p className="mcp-connect__caption" role="status">
                  公开 HTTPS 回调格式有效 · 客户端身份仍未经核验。
                </p>
              )}
              {local && (
                <p className="mcp-connect__caption" role="status">
                  本机回环格式有效 · 请在运行 MCP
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
                <div className="mcp-connect__result">
                  <strong role="status">登记完成 · 尚未授权</strong>
                  <div className="mcp-connect__result-field">
                    <span className="mcp-connect__caption">
                      Client ID（公开标识）
                    </span>
                    <code>{result.client_id}</code>
                    <CopyControl
                      value={result.client_id}
                      label="复制 Client ID"
                    />
                  </div>
                  <div className="mcp-connect__result-field">
                    <span className="mcp-connect__caption">
                      已登记回调（必须完全一致）
                    </span>
                    <code>{result.redirect_uris[0]}</code>
                    <CopyControl
                      value={result.redirect_uris[0]}
                      label="复制回调地址"
                    />
                  </div>
                  <p>
                    将以上内容及权限范围 <code>{result.scope}</code>{" "}
                    填回客户端，再从客户端发起授权。无需填写 Client Secret。
                    {local && " 使用原登记端口及路径，在同一设备完成授权。"}
                  </p>
                  <CopyControl value={result.scope} label="复制权限范围" />
                </div>
              )}
            </form>
          </InformationSurface>
          <section
            className="mcp-connect__steps"
            aria-labelledby="mcp-steps-heading"
          >
            <h2 id="mcp-steps-heading">从客户端发起授权</h2>
            <ol className="editorial-info__steps">
              <li>
                <div>
                  <h3>填写连接参数</h3>
                  <p>
                    使用下列配置。自动登记客户端会自行配置；手工登记客户端填写返回的
                    Client ID。
                  </p>
                </div>
              </li>
              <li>
                <div>
                  <h3>在班史网站确认</h3>
                  <p>
                    由客户端发起 OAuth
                    登录，在站内核对完整回调和授权范围，再决定是否同意。未授权时，单有
                    Client ID 不会连接。
                  </p>
                </div>
              </li>
              <li>
                <div>
                  <h3>返回并验证连接</h3>
                  <p>
                    同意后返回同一设备的客户端，等待它完成授权码交换，列出工具或调用{" "}
                    <code>get_connection_status</code> 检查连接。
                  </p>
                </div>
              </li>
            </ol>
            <dl className="mcp-connect__configuration">
              <div>
                <dt>传输方式</dt>
                <dd>Streamable HTTP</dd>
              </div>
              <div>
                <dt>授权方式</dt>
                <dd>Authorization Code + PKCE S256</dd>
              </div>
              <div>
                <dt>权限范围（scope）</dt>
                <dd>
                  <code>{scope}</code>
                </dd>
              </div>
              <div>
                <dt>客户端认证</dt>
                <dd>
                  <code>none</code>（无 Client Secret）
                </dd>
              </div>
              <div>
                <dt>资源（resource）</dt>
                <dd>与上方 MCP 服务器地址相同</dd>
              </div>
            </dl>
          </section>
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
