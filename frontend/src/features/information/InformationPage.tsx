import { useEffect } from "react";
import {
  ArrowRight,
  Clock3,
  FileText,
  Mail,
  MessageCircle,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Link } from "react-router";
import "./information.css";
import { JoinRecruitmentPage } from "./JoinRecruitmentPage";

const pages = {
  guide: (
    <>
      <h1>📘 新手指南</h1>
      <p>
        <strong>🔍 搜索：</strong>
        点击“搜索全部史事”，可输入关键词，按人物、时间筛选可阅览的史事。
      </p>
      <p>
        <strong>🎲 随机品读：</strong>
        点击“随机品读”按钮，可随机抽取一条记录，支持按人物、时间段筛选。
      </p>
      <p>
        <strong>📜 浏览正史：</strong>点击“正史”后选择学期，查看对应学期的史事。
      </p>
      <p>
        <strong>👥 相关人物：</strong>
        点击“相关人物”浏览当前账号可见的档案，再点击卡片阅读详细事迹。
      </p>
      <p>
        <strong>📖 纪传详情：</strong>
        点击时间轴卡片可查看完整内容、史官注释及相关人物。
      </p>
      <p>
        <strong>⭐ 提示：</strong>
        手机、平板和电脑均可浏览；登录后按账号权限阅览相关内容。
      </p>
    </>
  ),
  contribute: (
    <>
      <header className="editorial-info__header">
        <p className="editorial-info__eyebrow">投稿说明</p>
        <h1>如何投稿</h1>
        <p className="editorial-info__lead">
          欢迎向班史编纂委员会投稿！投稿内容可为班级趣事、人物轶事、重大事件等。
        </p>
      </header>
      <div className="editorial-info__columns">
        <section
          className="editorial-info__section"
          aria-labelledby="contribute-methods"
        >
          <h2 id="contribute-methods">投稿方式</h2>
          <div className="editorial-info__methods">
            <article className="editorial-info__method editorial-info__method--primary">
              <FileText
                className="editorial-info__icon"
                size={20}
                aria-hidden="true"
              />
              <div className="editorial-info__body">
                <h3>在线投稿</h3>
                <p>
                  登录后填写标题和正文；提交后在{" "}
                  <Link to="/account">账户页</Link> 查看投稿及采纳反馈。
                </p>
                <Button asChild className="editorial-info__action">
                  <Link to="/submit">
                    我要投稿 <ArrowRight size={16} aria-hidden="true" />
                  </Link>
                </Button>
              </div>
            </article>
            <article className="editorial-info__method">
              <Mail
                className="editorial-info__icon"
                size={20}
                aria-hidden="true"
              />
              <div className="editorial-info__body">
                <h3>发送邮件</h3>
                <p>
                  发送邮件至：
                  <span className="info-page__mono">
                    qingranoffice@icloud.com
                  </span>
                </p>
              </div>
            </article>
            <article className="editorial-info__method">
              <MessageCircle
                className="editorial-info__icon"
                size={20}
                aria-hidden="true"
              />
              <div className="editorial-info__body">
                <h3>联系编委会</h3>
                <p>
                  联系编委会成员直接提交；前往{" "}
                  <Link to="/joinus">加入我们</Link> 获取联系方式。
                </p>
              </div>
            </article>
          </div>
        </section>
        <section
          className="editorial-info__section"
          aria-labelledby="contribute-requirements"
        >
          <h2 id="contribute-requirements">投稿要求</h2>
          <ol className="editorial-info__steps" role="list">
            <li>内容真实、语言生动，可采用文言或白话。</li>
            <li>涉及人物请使用真实姓名或常用昵称。</li>
            <li>
              文字可直接在线投稿；图片、截图等素材可通过邮件或联系编委会提交。
            </li>
          </ol>
          <div className="editorial-info__note">
            <Clock3
              className="editorial-info__icon"
              size={20}
              aria-hidden="true"
            />
            <p>
              我们会在收到投稿后 <strong>5 个工作日</strong>内审核回复。
            </p>
          </div>
        </section>
      </div>
    </>
  ),
  joinus: null,
};

export type InformationPagePath = keyof typeof pages;

const titles: Record<InformationPagePath, string> = {
  guide: "使用指南",
  contribute: "投稿说明",
  joinus: "加入我们",
};

export function InformationPage({ page }: { page: InformationPagePath }) {
  useEffect(() => {
    const previousTitle = document.title;
    document.title = `${titles[page]} · 15班史记`;
    return () => {
      document.title = previousTitle;
    };
  }, [page]);

  if (page === "joinus") return <JoinRecruitmentPage />;

  return (
    <section
      className={
        page === "contribute"
          ? "archive-information archive-information--editorial"
          : "archive-information"
      }
    >
      <article
        className={
          page === "contribute"
            ? "editorial-info"
            : "archive-information__content"
        }
      >
        {pages[page]}
      </article>
    </section>
  );
}
