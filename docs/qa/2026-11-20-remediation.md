# 班史前端整改与验证记录

审查基准 `e80cb573477281339da766edbffb92aa828262b4`；2026-11-20 只读核对远端 `main` 指向同一提交。未向生产 API 提交数据、修改数据库或部署。以下状态描述实际覆盖范围；“待验证”包括需要账户、设备或人工判断的部分。

| 项目 | 状态和证据 | 主要文件 |
| --- | --- | --- |
| P0-01 日期 | 已修复且验证：纯日期、排序、筛选、统计、详情及分享使用日历日期；使用生产 API 只读返回的两条指定记录，在 Chromium 和 Firefox 的 UTC、America/New_York、Asia/Shanghai 中验证索引及详情日期。非法日期单测通过。 | `js/utils.js`、`js/core/controls.js`、`js/ui/render.js`、`js/ui/modal.js`、`js/features/stats.js`、`js/features/share.js` |
| P0-02 史文安全 | 已修复但待验证：四种标记白名单、文本/属性转义、后台 URL 协议约束及部分动态字段边界已整改；注入纯函数及浏览器测试通过。后台登录后所有动态分支未能实际操作。 | `js/utils.js`、`js/ui/modal.js`、`js/ui/render.js`、`js/admin.js`、`js/admin-utils.js` |
| P0-03 解析终止 | 已修复且验证：单向扫描、限制嵌套；未知标签、深层和长输入单测通过。 | `js/utils.js`、`tests/history-utils.test.mjs` |
| P0-04 默认密码 | 已修复但待验证：删除固定预填，保留密码管理器属性和密码建议；未使用真实账户测试注册。 | `admin.html` |
| P0-05 旧认证与开发模式 | 已修复但待验证：移除访客可开启的假开发身份及前端共享密码哈希；API 登录保留。旧共享密码在先前代码中不签发 API 令牌，无法维持账户态；失败提示提供联系编委会迁移路径。历史使用者与正常账户的兼容情况需人工确认。服务端权限风险见下文。 | `auth.js`、`login.js`、`tests/login-regression.cjs` |
| P1-01 可操作控件 | 已修复但待验证：主要史事、人物、搜索、关联结果改用按钮，键盘烟测覆盖主要路径；图谱节点的辅助技术操作需人工检查。 | `index.html`、`js/ui/render.js`、`js/ui/modal.js` |
| P1-02 弹窗 | 已修复但待验证：公共弹窗及后台弹窗补充语义、焦点与背景隔离，公共弹窗同步关闭并恢复焦点；测试覆盖史事弹窗、关联跳转、随机快速开关和减少动态效果。后台登录后弹窗和真实屏幕阅读器未测。 | `js/core/common.js`、`js/ui/modal.js`、`js/features/graph.js`、`js/admin.js` |
| P1-03 焦点 | 已修复但待验证：移除无替代的 outline 清除，提供全局焦点样式；主要页面 axe 检查和键盘烟测通过，仍需屏幕阅读器与全部后台控件人工复核。 | `css/base/`、`css/components/`、`css/museum-details.css`、`css/admin.css` |
| P1-04 后台导航 | 已修复但待验证：改用按钮、当前状态及键盘支持；没有账户，未动态验证登录后导航。 | `js/admin.js`、`css/admin.css` |
| P1-05 表单 | 已修复但待验证：登录/注册和后台未登录表单补充标签、选项卡和状态反馈；登录失败测试通过。后台业务表单仍需登录后逐项检查。 | `admin.html`、`login.html`、`js/admin.js`、`login.js` |
| P1-06 阅读 | 已修复但待验证：时间轴显示摘要与阅读操作，详情保留全文、注释、关联、分享和本地评注；合成数据浏览器操作通过，极长全文的所有设备需人工复核。 | `js/ui/render.js`、`js/ui/modal.js`、`css/museum-details.css` |
| P1-07 手机首屏 | 已修复且验证：压缩移动 Hero、分类和学期控件；320px 与 390px 本地截图经目视检查，合成数据测得首张卡片顶部分别约 796px 和 802px；正文大小未缩小。 | `css/museum-details.css` |
| P1-08 导航 | 已修复且验证：移动端显示全部主要链接；320–1920px 双引擎烟测无文档横向溢出。 | `css/museum-details.css` |
| P1-09 卷次上下文 | 已修复且验证：学期和分类更新 Hero，模拟数据测试六学期、URL、后退与排序；尚未覆盖每种非法 URL 组合。 | `js/core/controls.js` |
| P2-01 搜索范围 | 已修复且验证：入口明确为全部史事并显示总数；人物视图不再显示错误的“0 条史事”。 | `js/core/controls.js`、`js/ui/modal.js` |
| P2-02 搜索 | 已修复但待验证：手机布局、筛选名称/状态、安全高亮、清空防抖和日期筛选已处理；320px 实测部分路径，全部筛选组合未覆盖。 | `js/ui/modal.js`、`css/components/search.css`、`css/museum-details.css` |
| P2-03 随机入口 | 已修复且验证：人物与统计视图隐藏不适用入口；随机品读及快速关闭/重开经浏览器验证。 | `js/core/controls.js`、`js/ui/modal.js` |
| P2-04 本地评注 | 已修复且验证：标注仅当前设备，支持读取/添加/删除并处理写入错误；模拟容量异常时保留输入并显示错误。 | `js/features/comments.js`、`tests/interaction-regression.cjs` |
| P2-05 图谱与统计 | 已修复但待验证：统计文字摘要、组件失败提示、图谱操作说明及按史事索引关系；真实库配合合成数据验证空、单人、120 人图谱及统计切换。真实 iOS 手势与大型密集关系的可读性需人工验证。 | `js/features/graph-data.js`、`js/features/graph.js`、`js/features/stats.js` |
| P2-06 加载与空状态 | 已修复但待验证：API 回退明确提示、组件失败停止重试并显示错误；模拟 API 503、格式错误和浏览器存储不可用测试通过，损坏响应不会部分覆盖备用数据。投稿/后台登录后全部错误状态未测。 | `auth.js`、`js/features/stats.js`、`js/features/graph.js` |
| P2-07 分享图 | 已修复且验证：米白朱红、长文节选、Blob 空值及 URL 释放；原版 html2canvas 在合成短文及长文生成 PNG。真实 iOS 保存未测。 | `js/features/share.js` |
| P2-08 时间轴标记 | 已修复且验证：移除列表默认标记，保留节点；桌面及移动截图检查。 | `css/components/timeline.css` |
| P2-09 样式 | 已修复但待验证：统一部分输入/下拉旧深色规则与焦点；移动、登录、后台未登录经检查，未覆盖所有授权后台状态。 | `css/components/`、`css/museum-theme.css`、`css/museum-details.css` |
| P2-10 减少动态效果 | 已修复但待验证：全局减少运动规则及不依赖关闭动画的生命周期；双引擎烟测使用 reduce，完整运动场景需设备复核。 | `css/museum-details.css`、`js/core/common.js` |
| P2-11 登录跳转 | 已修复但待验证：只接受同源 HTTP(S) 目标，默认首页；失败保留输入已测，未模拟或验证真实成功登录。 | `login.js`、`tests/login-regression.cjs` |
| P2-12 编纂办法链接 | 已修复且验证：删除虚构入口；本地 HTML 资源链接测试通过，公开文档与三项 CDN 地址返回 HTTP 200。编纂办法真实页面未找到，入口保持隐藏。 | `js/core/common.js`、`js/ui/modal.js`、`tests/static-links.test.mjs` |
| P2-13 免责声明 | 已修复但待验证：去除与现状明显不符的绝对表述、提供联系入口；账户数据、第三方服务、未成年人信息及删除流程须编委会和相关当事人确认，未作法律审查。 | `disclaimer.html` |
| P2-14 后台体验 | 已修复但待验证：未登录表单、导航、弹窗、保存防重复及部分移动样式；未登录页面实测，无账户时仅静态审查受保护工作流。 | `admin.html`、`js/admin.js`、`js/admin-utils.js`、`css/admin.css` |
| 8.1 CSS | 已修复但待验证：将公共主题与导航/图谱/响应式补充分文件，减少部分旧深色规则；所有 HTML 的 CSS 基础静态检查通过，仍需真实设备与后台视觉复核。 | `css/museum-theme.css`、`css/museum-details.css`、相关 HTML |
| 8.2 后台模块化 | 已修复但待验证：提取 URL/转义/日期等共享工具并加单测。后台业务仍集中在 `admin.js`、仍有内联处理器；在没有账户的条件下未进行大范围重构。 | `js/admin-utils.js`、`js/admin.js` |
| 8.3 性能 | 已修复但待验证：图表、图谱和分享按需加载，首屏主题同步加载，统一版本参数避免浏览器缓存混用；真实设备性能指标未测。 | `index.html`、`js/utils.js`、`js/features/` |
| 8.4 URL 状态 | 已修复但待验证：类别、学期、史事/人物排序、单/双排及浏览器历史部分已覆盖；全部非法参数和状态组合尚未穷举。 | `js/core/controls.js`、`tests/url-regression.cjs` |
| 8.5 自动检查 | 已修复且验证：Node 24.15+ 下 JS、CSS、HTML 基础检查、纯函数/无令牌接口测试、浏览器和截图对比脚本；规则为基础检查而非完整安全或无障碍证明。 | `package.json`、`eslint.config.mjs`、`.stylelintrc.json`、`.htmlvalidate.json`、`tests/` |

## 可重复验证

1. `npm ci`；使用 Node 24.15 或更高版本。`npm run check` 运行基础静态检查及单元测试。2026-11-20 执行通过；`npm audit` 无已知漏洞（仅针对本次安装时依赖）。
2. 使用 `python3 -m http.server 8765 --directory history` 启动仅供测试的本地服务，并安装 Playwright 的 Chromium 和 Firefox；`npm run test:browser` 使用拦截 API 的合成数据，运行八个视口及搜索、存储失败、URL、登录失败测试。可用 `HISTORY_TEST_URL` 或 `CHROMIUM_PATH` 配置。
3. 将 Chart.js 4.4.7、vis-network 9.1.9、html2canvas 1.4.1 的官方分发文件分别命名 `chart.js`、`vis.js`、`html2canvas.js` 放入 `HISTORY_TEST_DEPS` 指向的目录，运行 `npm run test:components`。它不提交数据或访问受保护流程。
4. 本文记录时的旧版截图对比依赖第二个基准服务器。当前 CI/CD 质量基础设施改为仓库内审阅截图：启动 `history/` 本地服务器后运行 `npm run test:visual`；有意更新前先检查 `visual-regression-artifacts/` 下的当前图和差异图，再通过 `npm run test:visual:update` 更新所选页面、视口和主题的 PNG。普通测试按 2% 差异预算失败，不能把更新基线当作自动验收。

## 本次环境结果及限制

- Debian 13、Node 24.19.0、Chromium 154.0.8037.57、Firefox 153.0。两种引擎 320、360、390、430、768、1024、1440、1920px 烟测通过。根字体 200% 在 320、390、1440px 未见文档溢出；这不等同于浏览器缩放或 iOS 文字缩放。
- axe-core 4.10.3 对 390px 首页、史事弹窗、登录、投稿未登录及后台未登录检查，弹窗动画结束后无报告违规；检查不是屏幕阅读器验收。动画中途一次对比度检查报告背景过渡问题，动画结束后不再报告。
- 2026-11-20 的基准/当前截图差异约：320–430px 16%–19%，768px 约 5%，1024–1920px 约 1%–3%；差异主要来自移动布局和索引摘要，像素差异不能证明视觉正确。已目视检查 320、390 和 1440px 的合成页面。
- WebKit 包已下载但环境缺少 `libgtk-4.so.1`、`libgraphene-1.0.so.0`、`libharfbuzz-icu.so.0`、`libmanette-0.2.so.0`、`libhyphen.so.0`、`libGLESv2.so.2`，无法运行；未测试真实 Windows 浏览器或 iOS Safari。
- 未获得测试账户：没有模拟成功验证受保护流程，也未声称后台登录后、投稿成功、审核、保存或权限矩阵通过。未修改任何史事或人物原文。

## 需要人工处理的权限和隐私问题

仅静态审查及无令牌测试：`worker/src/routes/records.js` 和 `functions/_lib/routes/records.js` 中，非作者只要满足 DraftWriter 最低角色即可通过 `handleUpdateRecord` 检查；对“只能修改自己的草稿”的限制仅在作者本人为 DraftWriter 时生效，和相邻注释不一致。`handleListRecords` 的作者过滤只在显式请求 `status=draft` 时生效。`handleUpdateMaterial` 允许提交者写入 `status`；空用户表首个注册者成为最高角色的初始化与并发行为也需复核。这些风险未经登录后实测，须由编委会确认实际权限规则并在两套后端修复验证；本次遵守不调整角色权限体系的约束，未改服务端行为。

旧共享密码仅做过前端哈希匹配，不产生服务端令牌，原实现跳转后不能维持账户态；现移除该固定哈希和误导性成功提示。原有 API 账户不受此项代码变更影响；如有依赖共享密码的使用者，请编委会核实身份并通过现有账户流程协助迁移，不应将共享密码作为身份凭据。
