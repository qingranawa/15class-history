import { useEffect, useRef, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router";
import {
  ArrowRight,
  BookOpen,
  ChevronRight,
  FileText,
  Flag,
  LockKeyhole,
  MessageCircle,
  Scale,
  ShieldAlert,
  ShieldCheck,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { HomeReturnLink } from "@/components/shared/HomeReturnLink";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useSession } from "@/session/session-context";
import {
  ReceiptPanel,
  RightsApplication,
} from "@/features/rights/RightsApplication";
import { RightsTracking } from "@/features/rights/RightsTracking";
import {
  guestRequest,
  issueType,
  issueTypes,
  noticeSchema,
  recordId,
  type IssueType,
  type Receipt,
  type RightsNotice,
} from "@/features/rights/rights-model";
import "@/features/rights/rights.css";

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
  ShieldAlert,
  MessageCircle,
  Scale,
];
type Tab = "notice" | "apply" | "mine";

function RightsOverview({
  onApply,
  onTrack,
  notice,
}: {
  onApply: (type: IssueType) => void;
  onTrack: () => void;
  notice: RightsNotice | null;
}) {
  return (
    <>
      <section
        className="rights-section"
        aria-labelledby="rights-notice-heading"
      >
        <p className="rights-kicker">01 / RIGHTS NOTICE</p>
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
                <Button variant="outline" onClick={() => onApply(item.type)}>
                  办理相关事项 <ArrowRight size={16} aria-hidden="true" />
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
        <p className="rights-kicker">02 / RIGHTS SERVICES</p>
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
                  <Button
                    variant="unstyled"
                    className="rights-service"
                    onClick={() => onApply(item.id)}
                  >
                    <Icon size={22} aria-hidden="true" />
                    <span>
                      <strong>{item.name}</strong>
                      <span>{item.description}</span>
                    </span>
                    <ArrowRight size={18} aria-hidden="true" />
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
        <p className="rights-kicker">03 / SUPERVISION</p>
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
                  onClick={() => onApply(item.id)}
                >
                  <Icon size={20} aria-hidden="true" />
                  <strong>{item.name}</strong>
                  <span>{item.description}</span>
                  <ArrowRight
                    size={18}
                    aria-hidden="true"
                    className="rights-supervision-arrow"
                  />
                </Button>
              );
            })}
        </div>
      </section>
      <section
        className="rights-section"
        aria-labelledby="rights-process-heading"
      >
        <p className="rights-kicker">04 / CASE TRACKING</p>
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
        <div className="rights-actions">
          <Button className="rights-primary" onClick={onTrack}>
            查询申请进度
          </Button>
          <Button asChild variant="outline">
            <Link to="/principle">查看制度依据</Link>
          </Button>
        </div>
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
    </>
  );
}

function RightsPage() {
  const location = useLocation();
  const changeLocation = useNavigate();
  const search = new URLSearchParams(location.search);
  const { snapshot } = useSession();
  const [notice, setNotice] = useState<RightsNotice | null>(null);
  const [noticeError, setNoticeError] = useState(false);
  const [reload, setReload] = useState(0);
  const [receipt, setReceipt] = useState<Receipt | null>(null);
  const [appealCase, setAppealCase] = useState<string | undefined>();
  const focusPanel = useRef(false);
  const container = useRef<HTMLDivElement>(null);
  const rawTab = search.get("tab");
  const tab: Tab = rawTab === "apply" || rawTab === "mine" ? rawTab : "notice";
  const type = issueType(search.get("type"));
  const linkedRecord = recordId(search.get("record"));
  useEffect(() => {
    const controller = new AbortController();
    setNoticeError(false);
    void guestRequest("/api/rights", noticeSchema, {
      signal: controller.signal,
    })
      .then((result) => {
        if (!controller.signal.aborted) setNotice(result);
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setNotice(null);
          setNoticeError(true);
        }
      });
    return () => controller.abort();
  }, [reload]);
  useEffect(() => {
    if (!focusPanel.current) return;
    focusPanel.current = false;
    const panel = container.current?.querySelector<HTMLElement>(
      '[role="tabpanel"]:not([hidden])',
    );
    panel?.focus({ preventScroll: true });
    panel?.scrollIntoView({ block: "start" });
  }, [tab, type]);

  function navigate(next: Tab, nextType?: IssueType | "", move = false) {
    const params = new URLSearchParams();
    if (next !== "notice") params.set("tab", next);
    const selectedType = nextType === undefined ? type : issueType(nextType);
    if (selectedType) params.set("type", selectedType);
    if (linkedRecord !== undefined) params.set("record", String(linkedRecord));
    if (nextType !== undefined && nextType !== "appeal")
      setAppealCase(undefined);
    focusPanel.current = move;
    void changeLocation(
      {
        pathname: location.pathname,
        search: params.toString(),
      },
      { preventScrollReset: true },
    );
    if (move && next === tab && (nextType === undefined || nextType === type)) {
      const panel = container.current?.querySelector<HTMLElement>(
        '[role="tabpanel"]:not([hidden])',
      );
      focusPanel.current = false;
      panel?.focus({ preventScroll: true });
      panel?.scrollIntoView({ block: "start" });
    }
  }
  return (
    <div className="rights-page" ref={container}>
      <HomeReturnLink />
      <header className="rights-hero">
        <div className="rights-hero-content">
          <p className="rights-kicker">RIGHTS &amp; PROTECTION</p>
          <h1>权利保障</h1>
          <p className="rights-hero-motto">尊重事实，保障权利。</p>
          <p className="rights-lead">
            每一位入史者的合法权益，都应当在历史记录与编纂过程中得到尊重和保障。
          </p>
          <div className="rights-actions">
            <Button
              className="rights-primary"
              size="lg"
              onClick={() => navigate("apply", type || undefined, true)}
            >
              行使我的权利 <ArrowRight size={18} aria-hidden="true" />
            </Button>
            <Button
              variant="outline"
              size="lg"
              onClick={() => navigate("mine", undefined, true)}
            >
              查询申请进度
            </Button>
          </div>
        </div>
        <span className="rights-hero-mark" aria-hidden="true">
          权
        </span>
      </header>
      {noticeError && (
        <div className="rights-inline-note" role="status">
          办理配置暂时无法读取，申请入口保持关闭。{" "}
          <Button
            variant="outline"
            size="sm"
            onClick={() => setReload((value) => value + 1)}
          >
            重新读取
          </Button>
        </div>
      )}
      <Tabs
        value={tab}
        ariaLabel="权利保障服务"
        onValueChange={(value) => navigate(value as Tab)}
      >
        <TabsList className="rights-tabs">
          <TabsTrigger value="notice">权利保障</TabsTrigger>
          <TabsTrigger value="apply">办理申请</TabsTrigger>
          <TabsTrigger value="mine">我的申请</TabsTrigger>
        </TabsList>
        <TabsContent value="notice">
          <RightsOverview
            notice={notice}
            onApply={(value) => navigate("apply", value, true)}
            onTrack={() => navigate("mine", undefined, true)}
          />
        </TabsContent>
        <TabsContent value="apply">
          {receipt ? (
            <>
              <ReceiptPanel
                receipt={receipt}
                onTrack={() => navigate("mine", undefined, true)}
              />
              <Button variant="outline" onClick={() => setReceipt(null)}>
                办理其他事项
              </Button>
            </>
          ) : (
            <RightsApplication
              key={snapshot.epoch}
              type={type}
              onType={(value) => navigate("apply", value)}
              linkedRecord={linkedRecord}
              appealCase={appealCase}
              notice={notice}
              onReceipt={setReceipt}
            />
          )}
        </TabsContent>
        <TabsContent value="mine">
          <RightsTracking
            key={snapshot.epoch}
            active={tab === "mine"}
            receipt={receipt}
            notice={notice}
            onAppeal={(caseId) => {
              setReceipt(null);
              setAppealCase(caseId);
              navigate("apply", "appeal", true);
            }}
          />
        </TabsContent>
      </Tabs>
      <div className="rights-closing">
        <h2>保障权利，维护史实。</h2>
        <p>壹拾伍班班史编纂委员会</p>
      </div>
    </div>
  );
}

export function RightsRoute() {
  const { snapshot } = useSession();
  useEffect(() => {
    const previousTitle = document.title;
    document.title = "权利保障 · 15班史记";
    return () => {
      document.title = previousTitle;
    };
  }, []);
  // Private receipt details and locally typed sensitive data cannot survive a session change.
  return <RightsPage key={snapshot.epoch} />;
}
