import { useEffect } from "react";
import { Link } from "react-router";
import "./information.css";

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
      <h1>📝 如何投稿</h1>
      <p>
        欢迎向班史编纂委员会投稿！投稿内容可为班级趣事、人物轶事、重大事件等。
      </p>
      <h2>投稿方式</h2>
      <ul>
        <li>
          登录后进入 <Link to="/submit">我要投稿</Link>
          ，填写标题和正文；提交后在 <Link to="/account">账户页</Link>{" "}
          查看投稿及采纳反馈。
        </li>
        <li>
          发送邮件至：
          <span className="info-page__mono">qingranoffice@icloud.com</span>
        </li>
        <li>或联系编委会成员直接提交（见“加入我们”获取联系方式）</li>
      </ul>
      <h2>投稿要求</h2>
      <ul>
        <li>内容真实、语言生动，可采用文言或白话。</li>
        <li>涉及人物请使用真实姓名或常用昵称。</li>
        <li>
          文字可直接在线投稿；图片、截图等素材可通过邮件或联系编委会提交。
        </li>
      </ul>
      <p className="info-page__note">
        📬 我们会在收到投稿后 5 个工作日内审核回复。
      </p>
    </>
  ),
  joinus: (
    <>
      <h1>🤝 加入我们</h1>
      <p>欢迎加入班史编纂委员会！请联系以下负责人：</p>
      <div className="info-contact-list">
        <article className="info-contact-card">
          <p className="info-contact-card__name">主任</p>
          <p className="info-contact-card__wechat">微信号：mojingran0109</p>
        </article>
        <article className="info-contact-card">
          <p className="info-contact-card__name">副主任</p>
          <p className="info-contact-card__wechat">微信号：H2816401189</p>
        </article>
      </div>
      <p className="info-page__note">请搜索微信号添加好友，备注“班史加入”。</p>
    </>
  ),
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

  return (
    <section className="archive-information">
      <article className="archive-information__content">{pages[page]}</article>
    </section>
  );
}
