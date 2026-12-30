import { useEffect, useState } from "react";
import { Link, Navigate, useLocation, useNavigate } from "react-router";
import {
  ArrowRight,
  BookOpen,
  ChevronRight,
  FileText,
  Flag,
  FolderOpen,
  Search,
  LockKeyhole,
  MessageCircle,
  Scale,
  ShieldAlert,
  ShieldCheck,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { EditorialHero } from "@/features/information/EditorialHero";
import { Select, FormField } from "@/components/ui/controls";
import {
  services,
  serviceForSlug,
  serviceHref,
  type Service,
} from "@/features/rights/rights-services";
import { NotFoundPage } from "./not-found";
import { RightsRecords } from "@/features/rights/RightsRecords";
import {
  GuardianConfirmation,
  GuardianRevocation,
} from "@/features/rights/GuardianConfirmation";
import { HomeReturnLink } from "@/components/shared/HomeReturnLink";
import { useSession } from "@/session/session-context";
import { appBrowserCredentials } from "@/session/browser-credentials";
import {
  ReceiptPanel,
  RightsApplication,
} from "@/features/rights/RightsApplication";
import { RightsTracking } from "@/features/rights/RightsTracking";
import {
  guestRequest,
  issueType,
  issueTypes,
  supervisionType,
  ticketHref,
  caseIdPattern,
  noticeSchema,
  recordId,
  type IssueType,
  type Receipt,
  type RightsNotice,
} from "@/features/rights/rights-model";
import "@/features/rights/rights.css";
import "@/features/rights/rights-overview.css";

const rightsNotices = [
  {
    title: "知情与同意权",
    body: "具有班级历史价值、来源正当、经核实且依法可以记载的事项，可以不事先逐一取得当事人同意；依法需要本人或监护人同意的，应依法取得。未提出异议或未回应不等于同意。",
    source: "编纂宪章第十四条",
    type: "other_rights",
  },
  {
    title: "异议与更正权",
    body: "入史者可查阅与本人有关的史事，对真实性、准确性和表达方式提出异议，并申请更正、补充有关记载或复核处理结果。",
    source: "编纂宪章第十六条",
    type: "record_objection",
  },
  {
    title: "个人信息与人格尊严保护",
    body: "人格尊严、名誉、隐私等权利不得被侵犯。实名记载须审查必要性及可能影响；可申请匿名化或限制公开范围。即使采用化名或匿名后仍可识别身份，也应采取必要保护措施。",
    source: "编纂宪章第十三、十五、十六条",
    type: "privacy",
  },
  {
    title: "删除及相关权利",
    body: "入史者可以要求删除不适宜继续保存或公开的内容。正式入史内容确需更正、补充、修订或删除时依规定程序办理，不得以网站访问等级、委员会成员身份或其他无关条件限制权利。",
    source: "编纂宪章第十六、十八、三十三条",
    type: "record_deletion",
  },
  {
    title: "投诉、监督与救济",
    body: "委员会及其成员接受合理监督。任何人均可对编纂内容、管理制度、网站功能及有关工作提出意见和建议；涉及本人权利的异议处理结果可申请复核。",
    source: "编纂宪章第十六、四十二、四十三条",
    type: "complaint",
  },
] as const;

const icons = [
  BookOpen,
  MessageCircle,
  FileText,
  ShieldCheck,
  FileText,
  LockKeyhole,
  Flag,
  FolderOpen,
  Search,
  ShieldAlert,
  MessageCircle,
  Scale,
];

const serviceDirectory = [
  {
    title: "查询工单",
    description: "查询已提交事项的办理进度及处理结果。",
    href: "/rights/query",
    Icon: Search,
  },
  {
    title: "我的工单",
    description: "查看及管理个人权利保障申请记录。",
    href: "/account?tab=tickets",
    Icon: FolderOpen,
  },
  {
    title: "监督与举报",
    description: "反映违规编纂行为及涉嫌侵害合法权益的问题。",
    href: "/rights/report",
    Icon: ShieldAlert,
  },
] as const;

function ServiceDirectory() {
  return (
    <section
      className="rights-section rights-directory"
      aria-labelledby="rights-directory-heading"
    >
      <div className="rights-section-title">
        <p className="rights-kicker">01 / SERVICE</p>
        <h2 id="rights-directory-heading">事务办理</h2>
      </div>
      <nav aria-label="权利保障服务">
        <ol className="rights-directory-list">
          {serviceDirectory.map(({ title, description, href, Icon }, index) => (
            <li key={href}>
              <Link
                to={href}
                className="rights-directory-link"
                aria-label={title}
                aria-describedby={`rights-directory-description-${index}`}
              >
                <span className="rights-index" aria-hidden="true">
                  {String(index + 1).padStart(2, "0")}
                </span>
                <Icon size={21} aria-hidden="true" />
                <span className="rights-directory-copy">
                  <strong>{title}</strong>
                  <span id={`rights-directory-description-${index}`}>
                    {description}
                  </span>
                </span>
                <ChevronRight size={18} aria-hidden="true" />
              </Link>
            </li>
          ))}
        </ol>
      </nav>
    </section>
  );
}

function RightsOverview({ notice }: { notice: RightsNotice | null }) {
  return (
    <div className="rights-overview-grid">
      <ServiceDirectory />
      <section
        className="rights-section rights-notice-section"
        aria-labelledby="rights-notice-heading"
      >
        <p className="rights-kicker">02 / RIGHTS NOTICE</p>
        <h2 id="rights-notice-heading">权利告知</h2>
        <p className="rights-lead">
          依据《15班史记》编纂宪章，了解你在班史记录、编纂及传播过程中享有的相关权利。
        </p>
        <div className="rights-disclosures">
          {rightsNotices.map((item, index) => (
            <details key={item.title}>
              <summary>
                <span className="rights-index">
                  {String(index + 1).padStart(2, "0")}
                </span>
                <span>{item.title}</span>
                <ChevronRight size={18} aria-hidden="true" />
              </summary>
              <div className="rights-disclosure-body">
                <p>{item.body}</p>
                <p className="rights-muted">{item.source}</p>
                <Button asChild variant="outline">
                  <Link to={ticketHref(item.type)}>
                    提交相关工单 <ArrowRight size={16} aria-hidden="true" />
                  </Link>
                </Button>
              </div>
            </details>
          ))}
        </div>
        <Link className="rights-text-link" to="/principle">
          查阅完整编纂宪章 <ArrowRight size={16} aria-hidden="true" />
        </Link>
      </section>
      <section
        className="rights-section"
        aria-labelledby="rights-services-heading"
      >
        <p className="rights-kicker">03 / RIGHTS SERVICES</p>
        <h2 id="rights-services-heading">权利行使</h2>
        <p className="rights-lead">
          如有关史事涉及你的权益，可通过以下渠道提出申请。
        </p>
        <ul className="rights-services">
          {issueTypes
            .filter((item) => item.category === "rights")
            .map((item, index) => {
              const Icon = icons[index]!;
              return (
                <li key={item.id}>
                  <Button variant="unstyled" className="rights-service" asChild>
                    <Link to={ticketHref(item.id)}>
                      <Icon size={22} aria-hidden="true" />
                      <span>
                        <strong>{item.name}</strong>
                        <span>{item.description}</span>
                      </span>
                      <ArrowRight size={18} aria-hidden="true" />
                    </Link>
                  </Button>
                </li>
              );
            })}
        </ul>
      </section>
      <section
        className="rights-section"
        aria-labelledby="rights-supervision-heading"
      >
        <p className="rights-kicker">04 / SUPERVISION</p>
        <h2 id="rights-supervision-heading">监督与举报</h2>
        <p className="rights-lead">
          欢迎依法依章对涉嫌违反编纂宪章、侵害权益及其他不当行为进行监督。
        </p>
        <div className="rights-supervision">
          {issueTypes
            .filter((item) => item.category === "supervision")
            .map((item, index) => {
              const Icon = icons[index + 6]!;
              return (
                <Button
                  variant="unstyled"
                  className="rights-supervision-card"
                  key={item.id}
                  asChild
                >
                  <Link to={ticketHref(item.id)}>
                    <Icon size={20} aria-hidden="true" />
                    <strong>{item.name}</strong>
                    <span>{item.description}</span>
                    <ArrowRight
                      size={18}
                      aria-hidden="true"
                      className="rights-supervision-arrow"
                    />
                  </Link>
                </Button>
              );
            })}
        </div>
      </section>
      <section
        className="rights-section"
        aria-labelledby="rights-process-heading"
      >
        <p className="rights-kicker">05 / CASE TRACKING</p>
        <h2 id="rights-process-heading">办理与反馈</h2>
        <ol className="rights-process" aria-label="事项办理流程">
          {["提交事项", "登记受理", "核查处理", "结果反馈"].map(
            (step, index) => (
              <li key={step}>
                <span>{step}</span>
                {index < 3 && <ChevronRight size={16} aria-hidden="true" />}
              </li>
            ),
          )}
        </ol>
        <p className="rights-muted">
          申请、举报及投诉材料仅应向具备相应权限的办理人员开放。
        </p>
        <div className="rights-faq">
          <h3>常见问题</h3>
          <details>
            <summary>是否需要登录才能行使权利？</summary>
            <p>
              不需要。第十八条规定，权利行使不受网站访问等级、委员会成员身份或者其他无关条件限制。在线受理具备条件时，未登录者可以通过独立的安全查询凭证跟踪事项。
            </p>
          </details>
          <details>
            <summary>什么时候受理？</summary>
            <p>
              编纂宪章第十七条规定，对入史者依法提出的查阅、更正、删除及其他申请，应在5个工作日内予以受理。这是受理要求，并非承诺办结时限。
            </p>
          </details>
          <details>
            <summary>个人信息如何得到保护？</summary>
            <p>
              {notice?.privacy_notice ||
                "个人信息处理说明尚待确认。当前不会通过未开放的办理入口接收个人信息。"}
            </p>
          </details>
          <details>
            <summary>如何联系委员会办理？</summary>
            <p>
              {notice?.confirmed_contact ||
                "本页的办理联系方式尚待确认。有关制度以现行编纂宪章为准。"}
            </p>
          </details>
          <details>
            <summary>能否匿名举报？</summary>
            <p>
              {notice?.anonymous_submission_enabled
                ? "匿名举报入口已按当前受理配置开放。"
                : "匿名举报的适用范围及办理规则尚待确认；一般权利申请不以注册账号为条件。"}
            </p>
          </details>
        </div>
      </section>
    </div>
  );
}

function useRightsNotice() {
  const [notice, setNotice] = useState<RightsNotice | null>(null);
  const [error, setError] = useState(false);
  const [reload, setReload] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    setNotice(null);
    setError(false);
    void guestRequest("/api/rights", noticeSchema, {
      signal: controller.signal,
    })
      .then((result) => {
        if (!controller.signal.aborted) setNotice(result);
      })
      .catch(() => {
        if (!controller.signal.aborted) setError(true);
      });
    return () => controller.abort();
  }, [reload]);
  return { notice, error, retry: () => setReload((value) => value + 1) };
}

function TicketNavigation() {
  return (
    <nav
      className="rights-actions rights-service-nav"
      aria-label="权利保障服务"
    >
      <Button asChild variant="outline">
        <Link to="/rights/ticket">提交工单</Link>
      </Button>
      <Button asChild variant="outline">
        <Link to="/rights/query">查询工单</Link>
      </Button>
      <Button asChild variant="outline">
        <Link to="/account?tab=tickets">我的工单</Link>
      </Button>
      <Button asChild variant="outline">
        <Link to="/rights/report">监督与举报</Link>
      </Button>
    </nav>
  );
}

function RightsPage({ notice }: { notice: RightsNotice | null }) {
  return (
    <div className="rights-page editorial-page-grid">
      <EditorialHero
        variant="rights"
        kicker="RIGHTS & PROTECTION"
        title="权利保障"
        subtitle="尊重事实，保障权利。"
        lead="每一位入史者的合法权益，都应当在历史记录与编纂过程中得到尊重和保障。"
        mark="权"
        actions={
          <Button asChild className="rights-primary" size="lg">
            <Link to="/rights/ticket">
              提交权利保障工单 <ArrowRight size={18} aria-hidden="true" />
            </Link>
          </Button>
        }
      />
      <RightsOverview notice={notice} />
      <div className="rights-closing">
        <h2>保障权利，维护史实。</h2>
        <p>壹拾伍班班史编纂委员会</p>
      </div>
    </div>
  );
}

function ServiceShell({
  title,
  kicker,
  lead,
  children,
  ticket = false,
}: {
  title: string;
  kicker: string;
  lead: string;
  children: React.ReactNode;
  ticket?: boolean;
}) {
  return (
    <div className="rights-page rights-service-page editorial-page-grid">
      {ticket ? (
        <nav className="rights-breadcrumb" aria-label="面包屑">
          <Link to="/rights">权利保障</Link>
          <ChevronRight size={15} aria-hidden="true" />
          <Link to="/rights/ticket">业务大厅</Link>
          <ChevronRight size={15} aria-hidden="true" />
          <span aria-current="page">{title}</span>
        </nav>
      ) : (
        <>
          <HomeReturnLink />
          <Link className="rights-text-link" to="/rights">
            返回权利保障
          </Link>
        </>
      )}
      <header className="rights-service-header">
        <p className="rights-kicker">{kicker}</p>
        <h1>{title}</h1>
        <p className="rights-lead">{lead}</p>
      </header>
      {children}
      {!ticket && <TicketNavigation />}
    </div>
  );
}

function TicketHall({ notice }: { notice: RightsNotice | null }) {
  return (
    <ServiceShell
      ticket
      title="权利工单办理大厅"
      kicker="RIGHTS SERVICES"
      lead="根据你的实际需求选择办理事项。权利行使不以网站访问等级或委员会成员身份为条件。"
    >
      <div className="rights-hall">
        {["史事查阅与核实", "个人权益保护", "处理结果与救济"].map(
          (title, group) => (
            <section key={title} className="rights-hall-group">
              <header>
                <p className="rights-kicker">0{group + 1} / SERVICE</p>
                <h2>{title}</h2>
              </header>
              <ul>
                {services
                  .filter((service) => service.group === group)
                  .map((service) => (
                    <li key={service.slug}>
                      <Link
                        to={serviceHref(service.slug)}
                        className="rights-hall-entry"
                      >
                        <span>
                          <strong>{service.title}</strong>
                          <small>{service.lead}</small>
                        </span>
                        <ArrowRight size={18} aria-hidden="true" />
                      </Link>
                    </li>
                  ))}
                {group === 2 &&
                  [
                    [
                      "工单查询",
                      "凭本人账户或安全查询凭证查看进度及结果。",
                      "/rights/query",
                    ],
                    [
                      "我的工单",
                      "查询本人历史登记的事项及反馈。",
                      "/account?tab=tickets",
                    ],
                    [
                      "监督与举报",
                      "反映涉嫌违规编纂、侵害权益及其他不当行为。",
                      "/rights/report",
                    ],
                  ].map(([label, detail, path]) => (
                    <li key={path}>
                      <Link to={path!} className="rights-hall-entry">
                        <span>
                          <strong>{label}</strong>
                          <small>{detail}</small>
                        </span>
                        <ArrowRight size={18} aria-hidden="true" />
                      </Link>
                    </li>
                  ))}
              </ul>
            </section>
          ),
        )}
      </div>
      <aside className="rights-hall-foot">
        <strong>办理说明</strong>
        <p>
          依《15班史记》编纂宪章第十七条，依法提出的查阅、更正、删除及其他申请应在五个工作日内受理；并非承诺办结时限。
        </p>
        {notice?.confirmed_contact && (
          <p>已确认的办理渠道：{notice.confirmed_contact}</p>
        )}
        <Link to="/principle" className="rights-text-link">
          查阅完整编纂宪章
        </Link>
      </aside>
    </ServiceShell>
  );
}
function ServicePage({
  service,
  notice,
  record,
  appealCase,
  originalProof,
  originalDecision,
  onReceipt,
}: {
  service: Service;
  notice: RightsNotice | null;
  record?: number | undefined;
  appealCase?: string | undefined;
  originalProof?: string | undefined;
  originalDecision?: string | undefined;
  onReceipt: (receipt: Receipt) => void;
}) {
  return (
    <ServiceShell
      ticket
      title={service.title}
      kicker="RIGHTS SERVICE"
      lead={service.lead}
    >
      <aside className="rights-service-basis">
        <Link to="/principle">编纂宪章 {service.basis}</Link>
        <h2>办理条件与材料</h2>
        <p>{service.materials}</p>
      </aside>
      {service.slug === "access" && (
        <RightsRecords notice={notice} inlineManual />
      )}
      {service.slug === "withdraw-consent" && (
        <section
          className="rights-revocation-section"
          aria-label="已有监护同意的独立撤回"
        >
          <h2>已有原核验凭证</h2>
          <GuardianRevocation standalone />
          <p>无原核验凭证时，可通过下方人工核查入口提出请求。</p>
        </section>
      )}
      <RightsApplication
        key={service.slug}
        type={service.type}
        service={service.slug}
        linkedRecord={record}
        notice={notice}
        report={false}
        appealCase={appealCase}
        originalProof={originalProof}
        originalDecision={originalDecision}
        onReceipt={onReceipt}
      />
      <aside className="rights-hall-foot">
        <strong>办理及后续查询</strong>
        <p>
          依宪章第十七条，依法提出的申请应在五个工作日内受理。受理不等于办结；办理结果可凭安全查询凭证或本人账户核验。
        </p>
        <div className="rights-secondary-links">
          <Link to="/rights/query">查询工单</Link>
          <Link to="/account?tab=tickets">我的工单</Link>
          <Link to="/rights/ticket">返回业务大厅</Link>
        </div>
      </aside>
    </ServiceShell>
  );
}
function ReportPage({
  type,
  record,
  notice,
  onReceipt,
}: {
  type: IssueType | "";
  record?: number | undefined;
  notice: RightsNotice | null;
  onReceipt: (receipt: Receipt) => void;
}) {
  const navigate = useNavigate();
  const selected = type || "record_report";
  return (
    <ServiceShell
      title="监督与举报"
      kicker="SUPERVISION & REPORTING"
      lead="对涉嫌违反宪章、侵害权利及不当行为提出举报、投诉。举报资料按正式制度保密，相关对象不得自行办理。"
    >
      <FormField label="监督事项类型">
        <Select
          value={selected}
          onChange={(event) =>
            void navigate(
              ticketHref(issueType(event.currentTarget.value), record),
              { replace: true },
            )
          }
        >
          {issueTypes
            .filter((item) => supervisionType(item.id) && item.id !== "appeal")
            .map((item) => (
              <option key={item.id} value={item.id}>
                {item.name}
              </option>
            ))}
        </Select>
      </FormField>
      <RightsApplication
        key={selected}
        type={selected}
        report
        linkedRecord={record}
        notice={notice}
        onReceipt={onReceipt}
      />
    </ServiceShell>
  );
}

// The root Outlet deliberately remounts on pathname changes. Transfer a
// receipt only to its intended next screen, in JS memory, never in history
// state or browser storage. Bind the short-lived handoff to credential epoch.
type ReceiptHandoff = {
  path: string;
  epoch: number;
  at: number;
  receipt?: Receipt;
  review?: {
    caseId: string;
    token?: string | undefined;
    decision?: string | undefined;
  };
};
let handoff: ReceiptHandoff | null = null;
function stageHandoff(
  path: string,
  data: Pick<ReceiptHandoff, "receipt" | "review">,
) {
  handoff = {
    path,
    epoch: appBrowserCredentials.credentialEpoch,
    at: Date.now(),
    ...data,
  };
}
function readHandoff(path: string) {
  return handoff?.path === path &&
    handoff.epoch === appBrowserCredentials.credentialEpoch &&
    Date.now() - handoff.at < 60_000
    ? handoff
    : null;
}

function RightsRouter() {
  const location = useLocation();
  const navigate = useNavigate();
  const { snapshot } = useSession();
  const path = location.pathname.replace(/\/+$/, "");
  const params = new URLSearchParams(location.search);
  const type = issueType(params.get("type"));
  const service = path.startsWith("/rights/ticket/")
    ? serviceForSlug(path.slice("/rights/ticket/".length))
    : undefined;
  const [receiptResult, setReceiptResult] = useState<Receipt | null>(
    () => readHandoff(path)?.receipt ?? null,
  );
  const [reviewProof] = useState(() => readHandoff(path)?.review ?? null);
  useEffect(() => {
    if (handoff?.path === path) handoff = null;
    const off = appBrowserCredentials.subscribe(() => {
      handoff = null;
      setReceiptResult(null);
    });
    return off;
  }, [path]);
  function showReceipt(receipt: Receipt) {
    stageHandoff("/rights/ticket/result", { receipt });
    void navigate("/rights/ticket/result", { replace: true });
  }
  function queryReceipt() {
    if (receiptResult)
      stageHandoff("/rights/query", { receipt: receiptResult });
    void navigate("/rights/query");
  }
  const record = recordId(params.get("record"));
  const { notice, error, retry } = useRightsNotice();
  const state = location.state as { appealCase?: unknown } | null;
  const appealCase =
    typeof state?.appealCase === "string" &&
    caseIdPattern.test(state.appealCase)
      ? state.appealCase
      : undefined;
  const tab = params.get("tab");
  const title =
    service?.title ??
    (path.endsWith("/result")
      ? "工单提交结果"
      : path.endsWith("/ticket")
        ? "权利工单办理大厅"
        : path.endsWith("/query")
          ? "工单查询"
          : path.endsWith("/records")
            ? "查询涉及本人的史事"
            : path.endsWith("/report")
              ? "监督与举报"
              : "权利保障");
  useEffect(() => {
    const previous = document.title;
    document.title = `${title} · 15班史记`;
    return () => {
      document.title = previous;
    };
  }, [title]);
  if (path === "/rights" && tab === "apply")
    return <Navigate replace to={ticketHref(type, record)} />;
  if (path === "/rights" && tab === "mine")
    return snapshot.status === "restoring" ? (
      <p role="status">正在确认账户身份…</p>
    ) : (
      <Navigate
        replace
        to={snapshot.identity ? "/account?tab=tickets" : "/rights/query"}
      />
    );
  if (path === "/rights" && tab !== null)
    return <Navigate replace to="/rights" />;
  if (path === "/rights") return <RightsPage notice={notice} />;
  if ((path === "/rights/ticket" || path === "/rights/report") && type) {
    const clean = ticketHref(type, record);
    if (clean !== path + location.search || location.hash)
      return (
        <Navigate
          replace
          to={clean}
          state={appealCase ? { appealCase } : null}
        />
      );
  }
  if (path === "/rights/ticket" && (location.search || location.hash))
    return <Navigate replace to="/rights/ticket" />;
  if (
    service &&
    (location.search !== (record ? "?record=" + record : "") || location.hash)
  )
    return (
      <Navigate
        replace
        to={serviceHref(service.slug, record)}
        state={appealCase ? { appealCase } : null}
      />
    );
  if (path === "/rights/guardian/revoke")
    return <Navigate replace to="/rights/ticket/withdraw-consent" />;
  if (path === "/rights/ticket/result" && (location.search || location.hash))
    return <Navigate replace to="/rights/ticket/result" />;
  if (path === "/rights/ticket/result")
    return (
      <ServiceShell
        ticket
        title="工单提交结果"
        kicker="TICKET RECEIPT"
        lead="登记结果与后续查询"
      >
        {receiptResult ? (
          <ReceiptPanel
            receipt={receiptResult}
            type={issueType(receiptResult.type)}
            onTrack={queryReceipt}
          />
        ) : (
          <p role="status">
            当前页面没有本次登记凭证。请使用已保存的安全查询凭证或本人账户查询，不要重复提交。
          </p>
        )}
        <div className="rights-secondary-links">
          <Button variant="unstyled" type="button" onClick={queryReceipt}>
            查询工单
          </Button>
          <Link to="/account?tab=tickets">我的工单</Link>
          <Link to="/rights/ticket" onClick={() => setReceiptResult(null)}>
            返回业务大厅
          </Link>
        </div>
      </ServiceShell>
    );
  if (
    [
      "/rights/query",
      "/rights/records",
      "/rights/guardian",
      "/rights/guardian/confirm",
      "/rights/guardian/revoke",
    ].includes(path) &&
    (location.search || location.hash)
  )
    return <Navigate replace to={path} />;
  // Explicit old guardian entry remains available without collecting an applicant's identity.
  if (
    [
      "/rights/guardian",
      "/rights/guardian/confirm",
      "/rights/guardian/revoke",
    ].includes(path)
  )
    return (
      <ServiceShell
        title="监护同意办理"
        kicker="GUARDIAN CONSENT"
        lead="仅供经实际核验的监护人确认或撤销同意。"
      >
        <div className="rights-form">
          {notice?.guardian_consent_enabled && notice.open ? (
            <GuardianConfirmation notice={notice} />
          ) : (
            <p role="status">
              监护确认线上核验尚未获准启用；已有同意仍可依原凭证撤回。
            </p>
          )}
          <Link
            className="rights-text-link"
            to="/rights/ticket/withdraw-consent"
          >
            监护人撤销同意
          </Link>
        </div>
      </ServiceShell>
    );
  if (path === "/rights/ticket" || path === "/rights/report" || service)
    return (
      <>
        {error && (
          <p role="status" className="rights-inline-note">
            暂时无法取得办理配置。
            <Button variant="outline" onClick={retry}>
              重新读取
            </Button>
          </p>
        )}
        {service ? (
          <ServicePage
            key={`${service.slug}:${record ?? ""}:${appealCase ?? ""}`}
            service={service}
            notice={notice}
            record={record}
            appealCase={appealCase}
            originalProof={
              reviewProof?.caseId === appealCase
                ? reviewProof?.token
                : undefined
            }
            originalDecision={
              reviewProof?.caseId === appealCase
                ? reviewProof?.decision
                : undefined
            }
            onReceipt={showReceipt}
          />
        ) : path === "/rights/report" ? (
          <ReportPage
            type={type}
            record={record}
            notice={notice}
            onReceipt={showReceipt}
          />
        ) : (
          <TicketHall notice={notice} />
        )}
      </>
    );
  if (path === "/rights/query")
    return (
      <ServiceShell
        title="工单查询"
        kicker="TICKET TRACKING"
        lead="工单编号不是身份凭据。请使用提交时的安全查询凭证，或由本人账户核验。"
      >
        <RightsTracking
          mode="query"
          active
          receipt={receiptResult}
          notice={notice}
          onAppeal={(caseId, token, decision) => {
            stageHandoff("/rights/ticket/review", {
              review: { caseId, token, decision },
            });
            void navigate(ticketHref("appeal"), {
              state: { appealCase: caseId },
            });
          }}
        />
      </ServiceShell>
    );
  if (path === "/rights/records")
    return (
      <ServiceShell
        title="查询涉及本人的史事"
        kicker="PERSONAL RECORD ACCESS"
        lead="通过本人身份核验查询现有可查阅记录，也可申请委员会详细人工核查。"
      >
        <RightsRecords notice={notice} />
      </ServiceShell>
    );
  return <NotFoundPage />;
}

export function RightsRoute() {
  const { snapshot } = useSession();
  return <RightsRouter key={snapshot.epoch} />;
}
