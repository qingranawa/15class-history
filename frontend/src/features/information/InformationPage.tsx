import "./information.css";

const pages = {
  "guide.html": (
    <>
          <h1>📘 新手指南</h1>
          <p><strong>🔍 搜索：</strong>点击顶部搜索框，可输入关键词并筛选按人物、时间查找史事。</p>
          <p><strong>🎲 随机品读：</strong>点击“随机品读”按钮，可随机抽取一条记录，支持按人物、时间段筛选。</p>
          <p><strong>📜 浏览正史：</strong>点击“正史”后选择年级，查看对应年级的纪传。</p>
          <p><strong>👥 相关人物：</strong>点击“相关人物”可查看所有登场人物，点击卡片可查看其详细事迹。</p>
          <p><strong>📖 纪传详情：</strong>点击时间轴卡片可查看完整内容、史官注释及相关人物。</p>
          <p><strong>⭐ 提示：</strong>页面支持响应式，手机、平板均可流畅使用。</p>
    </>
  ),
  "disclaimer.html": (
    <>
          <h1>⚖️ 免责声明</h1>
          <p>本网站（2025级15班班级史记）为班级内部记录平台，仅供同学间娱乐、留念，不代表任何官方立场。</p>
          <p>史事可能涉及真实人物姓名、昵称及相关经历。若当事人对记载内容有异议，或希望更正、删除相关记录，请通过<a href="joinus.html">联系页面</a>联系编纂委员会。</p>
          <p>网站处理账户和投稿数据以提供登录及投稿功能；本地评注保存在当前设备的浏览器中。网站使用第三方组件，具体隐私与未成年人信息处理方式需由编纂委员会确认。</p>
          <p>最终解释权归壹拾伍班班史编纂委员会所有。</p>
          <p className="info-page__link-wrap">
            <a className="info-page__link" href="https://docs.qq.com/pdf/DR1pmTnV1QVZvbmdH" target="_blank" rel="noopener noreferrer">📄 查看完整协议（PDF）</a>
          </p>
    </>
  ),
  "contribute.html": (
    <>
          <h1>📝 如何投稿</h1>
          <p>欢迎向班史编纂委员会投稿！投稿内容可为班级趣事、人物轶事、重大事件等。</p>
          <h2>投稿方式</h2>
          <ul>
            <li>发送邮件至：<span className="info-page__mono">qingranoffice@icloud.com</span></li>
            <li>或联系编委会成员直接提交（见“加入我们”获取联系方式）</li>
          </ul>
          <h2>投稿要求</h2>
          <ul>
            <li>内容真实、语言生动，可采用文言或白话。</li>
            <li>涉及人物请使用真实姓名或常用昵称。</li>
            <li>可附带图片、截图等素材。</li>
          </ul>
          <p className="info-page__note">📬 我们会在收到投稿后 5 个工作日内审核回复。</p>
    </>
  ),
  "joinus.html": (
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

export function InformationPage({ page }: { page: InformationPagePath }) {
  return (
    <section className="archive-information">
      <article className="archive-information__content">{pages[page]}</article>
    </section>
  );
}
