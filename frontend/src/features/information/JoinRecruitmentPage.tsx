import { useRef, useState } from "react";
import { Link } from "react-router";
import { ArrowRight, ArrowDown } from "lucide-react";
import { Button } from "@/components/ui/button";
import { HomeReturnLink } from "@/components/shared/HomeReturnLink";
import { roleLabel } from "@/session/staff-roles";
import { InformationSurface } from "./InformationLayout";
import "./join-recruitment.css";

const positions = [
  { role: "MaterialCollector", description: "整理用户投稿，管理编纂素材。" },
  { role: "DraftWriter", description: "编写史事稿件，整理史料并提交审核。" },
  { role: "Reviewer", description: "核查稿件，审查事实及内容质量。" },
  {
    role: "publicity",
    description: "班史宣传与班级文化交流（宪章所列职务）。",
  },
] as const;

const principles = [
  ["真实与审慎", "尊重事实，重视证据，不随意编造或夸大。"],
  ["尊重与公正", "保障个人权利，维护记录对象的尊严。"],
  ["责任与协作", "认真履行职责，共同维护编纂秩序。"],
  ["自主与成长", "发挥个人所长，在实践中积累经验。"],
] as const;

const steps = [
  ["表达意向", "了解岗位职责与编纂宪章，联系负责人。"],
  ["了解安排", "向负责人询问当前招募情况，说明意向。"],
  ["交流确认", "与负责人沟通工作内容、责任及加入意愿。"],
  ["等待通知", "以委员会实际决定及账号授权为准。"],
] as const;

function positionLabel(role: string) {
  return role === "publicity" ? "宣传委员" : roleLabel(role);
}

export function JoinRecruitmentPage() {
  const [interest, setInterest] = useState<string | null>(null);
  const application = useRef<HTMLHeadingElement>(null);
  function selectRole(role: string) {
    setInterest(positionLabel(role));
    application.current?.focus();
    application.current?.scrollIntoView({ block: "start" });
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
          {positions.map(({ role, description }, index) => (
            <li key={role}>
              <span className="join-number" aria-hidden="true">
                {String(index + 1).padStart(2, "0")}
              </span>
              <div className="join-position__title">
                <h3>{positionLabel(role)}</h3>
                <span>招募状态待确认</span>
              </div>
              <p>{description}</p>
              <Button
                variant="unstyled"
                type="button"
                className="join-position__action"
                onClick={() => selectRole(role)}
              >
                咨询岗位 <span className="sr-only">{positionLabel(role)}</span>
                <ArrowRight size={17} aria-hidden="true" />
              </Button>
            </li>
          ))}
        </ol>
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

      <section
        className="join-section join-application"
        aria-labelledby="join-application"
      >
        <p className="join-kicker">APPLICATION / 联系负责人</p>
        <h2 id="join-application" ref={application} tabIndex={-1}>
          提交加入申请
        </h2>
        <p className="join-section__intro">
          班史编纂委员会暂未开放在线招募申请表。请搜索微信号添加好友，备注“班史加入”，并向负责人说明意向岗位。
        </p>
        <p className="join-interest" role="status">
          {interest
            ? `已选择咨询意向：${interest}`
            : "你可以从上方目录选择意向岗位。"}
        </p>
        <div className="join-contacts">
          <div>
            <h3>主任</h3>
            <p className="info-contact-card__wechat">微信号：mojingran0109</p>
          </div>
          <div>
            <h3>副主任</h3>
            <p className="info-contact-card__wechat">微信号：H2816401189</p>
          </div>
        </div>
      </section>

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
