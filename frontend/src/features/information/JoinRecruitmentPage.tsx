import { useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { AppQueryProvider } from "@/api/query-provider";
import { Link, useLocation, useNavigate } from "react-router";
import { ArrowRight, ArrowDown } from "lucide-react";
import { Button } from "@/components/ui/button";
import { HomeReturnLink } from "@/components/shared/HomeReturnLink";
import { Dialog } from "@/components/ui/dialog";
import { RecruitmentGuardianWithdrawal } from "./RecruitmentGuardianConsent";
import {
  CopyRecruitmentText,
  RecruitmentApplicationForm,
  RecruitmentWithdrawal,
} from "./RecruitmentApplicationForm";
import {
  initialRoles,
  isApplicationRole,
  loadRecruitment,
  statusLabels,
  type ApplicationRole,
  type RecruitmentRole,
  type RevokedRecruitmentGuardian,
} from "./recruitment-data";
import { InformationSurface } from "./InformationLayout";
import "./join-recruitment.css";

const principles = [
  ["真实与审慎", "尊重事实，重视证据，不随意编造或夸大。"],
  ["尊重与公正", "保障个人权利，维护记录对象的尊严。"],
  ["责任与协作", "认真履行职责，共同维护编纂秩序。"],
  ["自主与成长", "发挥个人所长，在实践中积累经验。"],
] as const;

const steps = [
  ["提交申请", "了解岗位、阅读宪章并填写申请资料。"],
  ["初步审查", "委员会按现行制度受理申请，核对申请意向。"],
  ["交流确认", "沟通工作内容、责任及加入意愿。"],
  ["等待通知", "以委员会正式决定和账号授权为准。"],
] as const;

const questions = [
  [
    "谁可以申请加入？",
    "具体任职条件依照编纂委员会的组织管理制度确定。宪章第28条明确十五班同学可依照规定参与史料提供及编纂相关活动。",
  ],
  [
    "是否需要编纂经验？",
    "现行宪章未设统一的编纂经验门槛，具体岗位条件以正式公布的招募安排为准。",
  ],
  [
    "不确定意向岗位怎么办？",
    "申请时可选择暂未确定，并在后续沟通中了解岗位分工。",
  ],
  [
    "提交申请后如何审核？",
    "委员会根据现行组织管理制度开展审查及交流；任免事项按宪章规定办理。申请受理不等于正式加入。",
  ],
  [
    "委员承担哪些责任？",
    "按照宪章和职务分工履行职责，对相应工作负责，不超越职权，并保护相关人员合法权益。",
  ],
  [
    "可以申请调整岗位或退出吗？",
    "职务调整、离任与交接依照委员会的组织管理制度办理，可通过正式咨询渠道了解安排。",
  ],
  [
    "申请信息如何保护？",
    "在线申请仅用于招募受理和审查。实际访问范围、保存规则、删除及撤回渠道见申请入口的信息处理说明。",
  ],
] as const;

export function JoinRecruitmentPage() {
  return (
    <AppQueryProvider>
      <JoinRecruitmentContent />
    </AppQueryProvider>
  );
}

function JoinRecruitmentContent() {
  const location = useLocation();
  const navigate = useNavigate();
  const query = useQuery({
    queryKey: ["public-recruitment"],
    queryFn: ({ signal }) => loadRecruitment(signal),
    retry: false,
  });
  const config = query.isSuccess ? query.data : undefined;
  const roles = initialRoles.map(
    (fallback) =>
      config?.roles.find((role) => role.id === fallback.id) ?? fallback,
  );
  const param = new URLSearchParams(location.search).get("role");
  const selectedRole = isApplicationRole(param) ? param : "undecided";
  const [detail, setDetail] = useState<RecruitmentRole["id"] | null>(null);
  const current = roles.find((role) => role.id === detail);
  const [guardianRevocation, setGuardianRevocation] =
    useState<RevokedRecruitmentGuardian | null>(null);
  const application = useRef<HTMLHeadingElement>(null);

  function chooseRole(role: ApplicationRole, scroll = false) {
    const search = new URLSearchParams(location.search);
    search.set("role", role);
    navigate(
      {
        pathname: location.pathname,
        search: search.toString(),
        hash: scroll ? "#join-application" : location.hash,
      },
      { replace: !scroll, preventScrollReset: true },
    );
    if (scroll) {
      setDetail(null);
      requestAnimationFrame(() => {
        application.current?.focus({ preventScroll: true });
        application.current?.scrollIntoView({ block: "start" });
      });
    }
  }

  return (
    <>
      <header className="join-hero">
        <HomeReturnLink className="join-hero__back" />
        <div className="join-hero__content">
          <p className="join-kicker">JOIN OUR EDITORIAL COMMITTEE</p>
          <h1 aria-label="加入我们：执笔当下，留史未来。">
            执笔当下，
            <br />
            留史未来<span>。</span>
          </h1>
          <p className="join-hero__lead">
            每一段值得铭记的时光，都需要有人记录。我们邀请热爱记录、尊重事实、愿意承担责任的你，与我们共同编纂属于十五班的历史。
          </p>
          <div className="join-actions">
            <Button asChild size="lg" className="join-button">
              <a href="#positions">
                探索招募岗位 <ArrowDown size={16} aria-hidden="true" />
              </a>
            </Button>
            <Button
              asChild
              variant="outline"
              size="lg"
              className="join-button join-button--outline"
            >
              <a href="#join-application">提交加入申请</a>
            </Button>
          </div>
        </div>
        <div className="join-hero__mark" aria-hidden="true">
          史
        </div>
      </header>

      <InformationSurface
        className="join-mission"
        aria-labelledby="join-mission"
      >
        <h2 id="join-mission">
          让记忆有迹可循，
          <br />
          让历史有据可考。
        </h2>
        <p>
          我们致力于真实、审慎、有序地记录班级历史，尊重每一位同学的权利，让共同经历的时光得以保存与传承。
        </p>
      </InformationSurface>

      <section
        className="join-section"
        id="positions"
        tabIndex={-1}
        aria-labelledby="join-positions"
      >
        <p className="join-kicker">01 / OPEN POSITIONS</p>
        <h2 id="join-positions">寻找志同道合的你</h2>
        <p className="join-section__intro">
          以下是宪章及现行系统中的编纂岗位，具体职责和开放情况请向负责人确认。
        </p>
        <ol className="join-positions">
          {roles.map(({ id, name, description, status }, index) => (
            <li key={id}>
              <span className="join-number" aria-hidden="true">
                {String(index + 1).padStart(2, "0")}
              </span>
              <div className="join-position__title">
                <h3>{name}</h3>
                <span>{statusLabels[status]}</span>
              </div>
              <p>{description}</p>
              <Button
                variant="unstyled"
                type="button"
                className="join-position__action"
                onClick={() => setDetail(id)}
              >
                咨询岗位 <span className="sr-only">{name}</span>
                <ArrowRight size={17} aria-hidden="true" />
              </Button>
              <Button
                type="button"
                variant="outline"
                className="join-position__apply"
                disabled={!config?.open || status !== "recruiting"}
                onClick={() => chooseRole(id, true)}
              >
                申请此岗位 <span className="sr-only">{name}</span>
              </Button>
            </li>
          ))}
        </ol>
      </section>

      <section
        className="join-section join-organization"
        aria-labelledby="join-organization"
      >
        <p className="join-kicker">COMMITTEE / 组织与分工</p>
        <h2 id="join-organization">共同编纂，分工负责</h2>
        <p className="join-section__intro">
          委员会成立于2026年4月2日，是《15班史记》的编纂、审核、发布及管理机构。宪章第20—25条规定集体议事与职务分工相结合，组织架构、重要职务及人员任免等事项经集体审议决定。
        </p>
        <p className="join-section__intro">
          参与编纂应当遵守宪章、学校依法制定的管理规定，履行职责并保护入史者权益。具体任职条件、工作量及协作安排以委员会正式制度为准。
        </p>
      </section>
      <InformationSurface
        className="join-section join-principles"
        aria-labelledby="join-principles"
      >
        <p className="join-kicker">02 / OUR PRINCIPLES</p>
        <h2 id="join-principles">共同遵守的准则</h2>
        <div className="join-principles__grid">
          {principles.map(([title, description]) => (
            <div key={title}>
              <h3>{title}</h3>
              <p>{description}</p>
            </div>
          ))}
        </div>
        <Link className="text-link join-inline" to="/principle">
          阅读《15班史记》编纂宪章 <ArrowRight size={16} aria-hidden="true" />
        </Link>
      </InformationSurface>

      <section className="join-section" aria-labelledby="join-process">
        <p className="join-kicker">03 / APPLICATION PROCESS</p>
        <h2 id="join-process">从这里开始</h2>
        <p className="join-section__intro">
          具体加入安排以委员会现行制度及负责人确认的信息为准。
        </p>
        <ol className="join-process">
          {steps.map(([title, description], index) => (
            <li key={title}>
              <span className="join-number" aria-hidden="true">
                {String(index + 1).padStart(2, "0")}
              </span>
              <h3>{title}</h3>
              <p>{description}</p>
            </li>
          ))}
        </ol>
      </section>

      <section className="join-section" aria-labelledby="join-faq">
        <p className="join-kicker">04 / QUESTIONS &amp; ANSWERS</p>
        <h2 id="join-faq">常见问题</h2>
        <div className="join-faq">
          {questions.map(([question, answer]) => (
            <details key={question}>
              <summary>{question}</summary>
              <p>{answer}</p>
            </details>
          ))}
        </div>
      </section>
      <section
        className="join-section join-application"
        aria-labelledby="join-application"
      >
        <p className="join-kicker">05 / APPLICATION</p>
        <h2 id="join-application" ref={application} tabIndex={-1}>
          提交加入申请
        </h2>
        <p className="join-section__intro">
          请填写必要的申请信息，委员会按现行制度受理及审核。申请受理不代表正式任命。
        </p>
        {query.isError && (
          <p role="alert" className="join-section__intro">
            未能取得最新招募状态，在线申请保持关闭。
          </p>
        )}
        <RecruitmentApplicationForm
          config={config}
          roles={roles}
          selectedRole={selectedRole}
          guardianRevocation={guardianRevocation}
          onRoleChange={chooseRole}
          onRefresh={() => {
            void query.refetch();
          }}
        />
        {config?.withdrawal_supported && (
          <>
            <RecruitmentWithdrawal />
            <RecruitmentGuardianWithdrawal onRevoked={setGuardianRevocation} />
          </>
        )}
      </section>

      <section
        className="join-section join-contact-section"
        id="join-contacts"
        aria-labelledby="join-contact-title"
        tabIndex={-1}
      >
        <p className="join-kicker">06 / CONTACT</p>
        <h2 id="join-contact-title">联系负责人</h2>
        <p className="join-section__intro">
          岗位咨询与正式申请为独立渠道。咨询不代表申请已经提交。
        </p>
        {config?.contacts.length ? (
          <div className="join-contacts">
            {config.contacts.map((contact) => (
              <div key={contact.id}>
                <h3>
                  {contact.title}
                  {contact.name ? ` · ${contact.name}` : ""}
                </h3>
                <p className="info-contact-card__wechat">
                  微信号：{contact.wechat}
                </p>
                <CopyRecruitmentText
                  value={contact.wechat}
                  label="复制微信号"
                />
              </div>
            ))}
          </div>
        ) : (
          <p className="join-section__intro">
            当前没有已获准公开的负责人联系方式。
          </p>
        )}
      </section>

      {current && (
        <Dialog
          open={true}
          onOpenChange={(open) => {
            if (!open) setDetail(null);
          }}
          title={current.name}
          description={current.description}
        >
          <div className="join-role-detail">
            <p className="join-role-status">{statusLabels[current.status]}</p>
            <h3>岗位职责与工作内容</h3>
            <ul>
              {current.duties.map((duty) => (
                <li key={duty}>{duty}</li>
              ))}
            </ul>
            <h3>任职条件</h3>
            {current.requirements.length ? (
              <ul>
                {current.requirements.map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
            ) : (
              <p>以委员会正式公布的岗位条件为准。</p>
            )}
            <h3>组织与协作</h3>
            <p>{current.collaboration}</p>
            {current.workload && (
              <>
                <h3>预计工作量</h3>
                <p>{current.workload}</p>
              </>
            )}
            <div className="join-actions">
              <Button
                className="join-button"
                type="button"
                disabled={!config?.open || current.status !== "recruiting"}
                onClick={() => chooseRole(current.id, true)}
              >
                申请此岗位
              </Button>
              <Button
                asChild
                variant="outline"
                className="join-button join-button--outline"
              >
                <a href="#join-contacts" onClick={() => setDetail(null)}>
                  联系负责人
                </a>
              </Button>
            </div>
          </div>
        </Dialog>
      )}

      <InformationSurface
        className="join-closing"
        aria-labelledby="join-closing"
      >
        <p className="join-kicker">THE NEXT CHAPTER</p>
        <h2 id="join-closing">下一篇章，由我们共同书写。</h2>
        <p>十五班的历史，也有你的笔迹。</p>
        <Button asChild size="lg" className="join-button">
          <a href="#join-application">
            加入编纂委员会 <ArrowRight size={16} aria-hidden="true" />
          </a>
        </Button>
      </InformationSurface>
    </>
  );
}
