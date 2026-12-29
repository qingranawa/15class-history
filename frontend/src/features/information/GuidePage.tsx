import { useEffect, type ReactNode } from "react";
import { ArrowRight, ChevronDown } from "lucide-react";
import { Link, useLocation } from "react-router";
import { Button } from "@/components/ui/button";
import { InformationLayout, InformationSurface } from "./InformationLayout";
import "./guide-page.css";

const chapters = [
  ["search", "阅览班史"],
  ["participate", "投稿与账户"],
  ["agent-mcp", "MCP 接入"],
  ["troubleshooting", "常见问题"],
] as const;

const readingEntries = [
  [
    "搜索史事",
    "在首页选择“搜索全部史事”，输入关键词，也可按人物、时间筛选当前可阅览的史事。",
  ],
  [
    "随机品读",
    "选择“随机品读”，随机抽取一条记录；可以先按人物或时间段限定范围。",
  ],
  ["浏览正史", "进入正史，选择学期，按时间轴查看对应学期的史事。"],
  [
    "相关人物",
    "在相关人物栏目阅览当前账号可见的档案，点击人物卡片查看详细事迹。",
  ],
  ["纪传详情", "点击时间轴上的史事卡片，阅读完整内容、史官注释与相关人物。"],
] as const;

const toolEntries = [
  ["get_connection_status", "查看连接是否有效及授权管理入口，不返回账户身份。"],
  ["get_history_site_guide", "查阅网站用途、编纂规范与业务入口。"],
  ["get_editorial_guidelines", "了解编纂、叙事、史评及文学加工的公开规范。"],
  ["get_archive_taxonomy", "查看学期、栏目及审核状态的公开枚举。"],
  ["get_submission_workflow", "查阅投稿与审核流程，不读取个人稿件。"],
  ["get_event_format", "了解史事字段与类型，不返回真实范例。"],
  [
    "get_public_archive_summary",
    "查看零级已审核公开记录总量所在的五档区间之一，不提供逐条内容。",
  ],
  ["open_history_section", "取得固定的站内业务入口，实际操作仍在网站完成。"],
] as const;

const questions = [
  [
    "客户端只有本地命令或 SSE 接口，能否接入？",
    "本入口采用 MCP Streamable HTTP 和站内 OAuth。仅支持本地 stdio、旧式 SSE 或不能处理 OAuth PKCE S256 的客户端不适用。请先查阅你所用客户端的远程 MCP 支持说明。",
  ],
  [
    "提示回调无效或 redirect URI 不匹配？",
    "从客户端核对完整回调，原样登记并使用同一地址发起授权，回调的域名、端口及路径也必须完全一致。公开回调须为固定 HTTPS；本机原生客户端只允许 HTTP 的 localhost、127.0.0.1、[::1]，精确端口（非80）及路径。禁止其它 IP、私网地址、查询、片段、通配符和编码。客户端换端口须重新登记。在电脑运行的客户端必须使用同一台电脑授权。",
  ],
  [
    "登记暂达上限，或者 Client ID 失效？",
    "限流时稍后重试，不要连续登记。尚未完成授权码有效交换的动态登记最长保留 24 小时，成功交换后的登记有效期为 90 天；过期后可用原回调重新登记。",
  ],
  [
    "连接返回 401 或授权已过期？",
    "先检查是否已在网站登录并同意，或是否撤销、超过七日授权期限。支持的客户端会刷新短期访问令牌；授权本身到期时须重新发起连接，不要把网站密码或个人令牌填入客户端。",
  ],
  [
    "为什么不能搜索真实史事或让 Agent 直接投稿？",
    "公开 Agent MCP 只返回八项只读、无个人资料的指南能力。实际史事、投稿、审核、管理等必须回到班史网站，遵守账号权限与工作流程。原有独立私有 MCP 的 75 项工具不属于本公开连接。",
  ],
] as const;

function Chapter({
  id,
  index,
  title,
  children,
}: {
  id: string;
  index: string;
  title: string;
  children: ReactNode;
}) {
  return (
    <section className="guide-page__chapter" aria-labelledby={id}>
      <header className="guide-page__chapter-heading">
        <p className="guide-page__number">{index}</p>
        <h2 id={id} tabIndex={-1}>
          {title}
        </h2>
      </header>
      {children}
    </section>
  );
}

export default function GuidePage() {
  const { hash } = useLocation();

  useEffect(() => {
    const previous = document.title;
    document.title = "使用指南 · 15班史记";
    return () => {
      document.title = previous;
    };
  }, []);

  // The independently lazy-loaded guide can mount after Router's initial
  // scroll-restoration pass. Honour only the known, public chapter anchors.
  useEffect(() => {
    const id = hash.slice(1);
    if (!chapters.some(([anchor]) => anchor === id)) return;
    const heading = document.getElementById(id);
    heading?.focus({ preventScroll: true });
    heading?.parentElement?.scrollIntoView({ block: "start" });
  }, [hash]);

  return (
    <InformationLayout page="guide">
      <div className="guide-page">
        <header className="guide-page__header">
          <p className="editorial-info__eyebrow">15班史记 · 阅览手册</p>
          <h1>
            新手指南<span aria-hidden="true">。</span>
          </h1>
          <p className="guide-page__lead">
            从第一次品读，到参与编纂，再到连接你的智能体。在这里找到每一步的入口。
          </p>
          <p className="guide-page__imprint">
            壹拾伍班班史编纂委员会 <span>READER’S GUIDE</span>
          </p>
        </header>
        <div className="guide-page__book">
          <nav className="guide-page__contents" aria-label="指南目录">
            <p>
              卷目 <span> CONTENTS</span>
            </p>
            <ol role="list">
              {chapters.map(([id, label], index) => (
                <li key={id}>
                  <Link to={"#" + id} replace={false}>
                    <span aria-hidden="true">
                      {String(index + 1).padStart(2, "0")}
                    </span>
                    {label}
                  </Link>
                </li>
              ))}
            </ol>
          </nav>
          <div className="guide-page__chapters">
            <Chapter id="search" index="01 / READING" title="阅览班史">
              <p>
                手机、平板与电脑均可阅览。登录后，按账号实际权限查看相关内容。
              </p>
              <dl className="guide-page__entries">
                {readingEntries.map(([name, description]) => (
                  <div key={name}>
                    <dt>{name}</dt>
                    <dd>{description}</dd>
                  </div>
                ))}
              </dl>
              <Button asChild variant="outline">
                <Link to="/">
                  前往班史卷目 <ArrowRight size={16} aria-hidden="true" />
                </Link>
              </Button>
            </Chapter>
            <Chapter id="participate" index="02 / EDITORIAL" title="投稿与账户">
              <p>
                尊重事实及记录对象的权利。投稿前阅读编纂宪章和投稿说明，再登录提交草稿；审核与采纳反馈可在自己的账户页查看。
              </p>
              <div className="guide-page__actions">
                <Button asChild>
                  <Link to="/submit">
                    提交草稿 <ArrowRight size={16} aria-hidden="true" />
                  </Link>
                </Button>
                <Link to="/contribute">投稿指南</Link>
                <Link to="/principle">编纂宪章</Link>
                <Link to="/account">我的账户</Link>
              </div>
            </Chapter>
            <Chapter
              id="agent-mcp"
              index="03 / OPEN INTERFACE"
              title="Agent MCP 接入"
            >
              <p>
                MCP（Model Context
                Protocol）是一种让智能体调用外部工具的标准。班史的公开远程 MCP
                使你的智能体在本人授权后了解编纂规范、投稿流程与站内业务入口；它不是个人史料数据库，也不代替网站登录。
              </p>
              <InformationSurface
                className="guide-page__endpoint"
                aria-label="服务器与连接入口"
              >
                <div>
                  <span className="guide-page__small-label">
                    服务器地址 · STREAMABLE HTTP
                  </span>
                  <code>
                    https://history.qingran.vip
                    <wbr />
                    /api/mcp/public
                  </code>
                </div>
                <Button asChild>
                  <Link to="/mcp-connect">
                    前往接入页面 <ArrowRight size={16} aria-hidden="true" />
                  </Link>
                </Button>
              </InformationSurface>
              <h3>接入之前</h3>
              <p>
                请确认客户端支持远程 MCP Streamable HTTP、OAuth 授权码与 PKCE
                S256，并可使用它自己的固定公开 HTTPS 或本机原生 HTTP
                回环地址。当前服务器支持 MCP 协议版本
                2025-11-25、2025-06-18；是否能使用取决于客户端的实际兼容性。无需安装网站插件，也不要将网站的账号密码交给智能体。
              </p>
              <ol className="guide-page__steps" role="list">
                <li>
                  <h3>添加 MCP 服务器</h3>
                  <p>
                    在客户端的远程 MCP 设置中粘贴上方服务器地址，选择 OAuth
                    授权方式。支持自动发现的客户端可读取站点的 OAuth 元数据。
                  </p>
                </li>
                <li>
                  <h3>选择自动或手工登记</h3>
                  <p>
                    <strong>自动登记：</strong>支持
                    DCR（动态客户端登记）的客户端可从 OAuth
                    元数据发现注册入口，自动登记其固定回调。只需从客户端连接服务器，无需填自助登记表单。
                  </p>
                  <p>
                    <strong>手工登记：</strong>若客户端需要 Client ID，在
                    <Link to="/mcp-connect">自助接入页</Link>
                    输入它实际提供的完整回调，点击登记并复制返回的 Client
                    ID，填回该客户端。登记仅建立公开客户端标识，不等于班史授权；无需输入密码、个人令牌或
                    Client Secret。
                  </p>
                  <p>
                    公开 HTTPS 地址不可用非标准端口。本机原生客户端可使用
                    <code className="guide-page__callback">
                      http://localhost:8787/callback
                    </code>
                    （示例）、 127.0.0.1 或 [::1]
                    的精确回调。示例端口不是通用配置，请从客户端设置或连接日志复制实际回调；必须提供实际的显式非80端口与路径。不支持其它
                    IP、私网、站内域名、通配符、查询、片段或编码，也不支持任意更换端口。身份未经核验，登记不授予权限。
                  </p>
                </li>
                <li>
                  <h3>核对配置与本人授权</h3>
                  <dl className="guide-page__configuration">
                    <div>
                      <dt>传输方式</dt>
                      <dd>Streamable HTTP</dd>
                    </div>
                    <div>
                      <dt>权限范围（scope）</dt>
                      <dd>
                        <code>history:guide</code>
                      </dd>
                    </div>
                    <div>
                      <dt>授权方式</dt>
                      <dd>Authorization Code + PKCE S256</dd>
                    </div>
                    <div>
                      <dt>客户端认证方式</dt>
                      <dd>
                        <code>none</code>（公开客户端，无 Client Secret）
                      </dd>
                    </div>
                    <div>
                      <dt>资源（resource）</dt>
                      <dd>
                        <code>
                          https://history.qingran.vip
                          <wbr />
                          /api/mcp/public
                        </code>
                      </dd>
                    </div>
                  </dl>
                  <p>
                    由客户端发起连接，在班史网站登录。认真核对同意页展示的准确回调与授权范围；自助登记的客户端身份未经网站核验，不认识该域名就不要同意。确认后，回到客户端由它完成
                    OAuth 授权码交换，并校验回调的 state 与
                    issuer（iss）。本机回环须在客户端运行的同一设备授权；手机的
                    localhost
                    无法返回电脑；不要在手机上替电脑确认。如果客户端重启后回调端口变化，需要以新的完整地址重新登记，并在该客户端重新发起授权。
                  </p>
                </li>
                <li>
                  <h3>验证连接与撤销授权</h3>
                  <p>
                    连接完成后，让客户端列出工具或调用{" "}
                    <code>get_connection_status</code> 检查状态。访问令牌最长 15
                    分钟，支持客户端安全刷新；一次授权最长七日。可随时进入
                    <Link to="/account">我的账户</Link>
                    的“公开智能体授权”区域撤销，撤销后对应连接失效。
                  </p>
                </li>
              </ol>
              <details className="guide-page__details">
                <summary>
                  查看八项公开工具 <ChevronDown size={17} aria-hidden="true" />
                </summary>
                <dl className="guide-page__entries guide-page__tools">
                  {toolEntries.map(([name, description]) => (
                    <div key={name}>
                      <dt>
                        <code>{name}</code>
                      </dt>
                      <dd>{description}</dd>
                    </div>
                  ))}
                </dl>
              </details>
              <aside className="guide-page__note">
                <strong>关于授权与隐私</strong>
                <p>
                  此公开连接仅有八项只读工具。不会开放原有 75 项独立私有 MCP
                  工具，也不会提供真实史事正文、名册及个人资料或代为写入。需要提交、编辑和审核时请使用网站本身。
                </p>
              </aside>
            </Chapter>
            <Chapter id="troubleshooting" index="04 / HELP" title="常见问题">
              <div className="guide-page__faq">
                {questions.map(([question, answer]) => (
                  <details key={question} className="guide-page__details">
                    <summary>
                      {question} <ChevronDown size={17} aria-hidden="true" />
                    </summary>
                    <p>{answer}</p>
                  </details>
                ))}
              </div>
              <div className="guide-page__actions">
                <Button asChild variant="outline">
                  <Link to="/mcp-connect">
                    打开 MCP 接入 <ArrowRight size={16} aria-hidden="true" />
                  </Link>
                </Button>
                <Link to="/account">管理已有授权</Link>
              </div>
            </Chapter>
          </div>
        </div>
      </div>
    </InformationLayout>
  );
}
