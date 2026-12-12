---
last_updated: 2026-12-12
status: preparation-plan
baseline_branch: main
baseline_commit: 886b4ed3c154f4216ac194651843ee90160cfb89
---

# 班史 2.0 React 架构迁移准备与规划

> **状态说明：** 本文件记录已批准的技术决策、截至基准提交的代码调查结论和未来实施要求。第一阶段（迁移准备）已完成；React 应用、迁移代码和部署切换均尚未实施。本规划不授权开始第二阶段或之后的工作。

## 1. 目标、范围与决策状态

目标是在保留班史 2.0 现有业务、API、权限和发布安全边界的前提下，将当前多页面原生 HTML/CSS/JavaScript 前端逐步迁移为按业务领域组织的 React SPA。迁移与全面视觉改版分开实施：迁移先保持信息架构、功能、交互语义和博物馆档案式视觉定位；已记录的纯视觉问题集中留待 UI 优化阶段处理。

本规划区分三种状态：

| 状态 | 含义 |
| --- | --- |
| **已批准** | 本文件第二节列出的技术选型，核心选型不得在实施中自行替换。 |
| **已调查** | 有当前仓库代码或配置证据的现状；不以旧规划代替代码。 |
| **待落实/待验收** | 后续阶段必须完成的工作。目录、兼容范围和验收项是实施规划，不代表代码已经具备这些能力。 |

本次工作只执行第一阶段的代码调查、风险整理和文档编制，不安装依赖，不搭建 React，不改业务/API/部署配置，不迁移数据库，不删除旧前端，也不运行与文档变更无关的业务或浏览器测试。

## 2. 已批准的完整技术栈

以下选型已经批准，不在本规划中重新决策。正式实施时选用彼此兼容且维护状态良好的稳定版本，并提交 npm lockfile 锁定依赖；版本升级按单独变更评审。

| 领域 | 已批准选型 |
| --- | --- |
| 前端架构 | 前后端分离、按业务领域模块化的 SPA |
| UI 框架 / 语言 | React 19 / TypeScript，`strict` 模式 |
| 构建 | Vite |
| 路由 / 服务端数据 | TanStack Router / TanStack Query |
| CSS / 基础组件 | Tailwind CSS 4 / shadcn/ui |
| 高级组件 | Prestige UI、Magic UI；只有明确需求时按需引入 |
| 动画 / 校验 | Motion / Zod |
| 表单 / 图标 | React Hook Form（复杂表单按需引入）/ Lucide React |
| 包管理 / 浏览器测试 | npm / Playwright |
| 保留服务 | Cloudflare Pages、Cloudflare Workers、Cloudflare D1 及现有 MCP 服务 |

不引入 Next.js、Redux、Zustand、微前端或缺乏明确业务需求的其他架构/依赖。全局交互状态优先使用 React 原生状态及组合；只有实际跨域需求成立时再提出新方案。任何核心选型变更须另行批准。

Tailwind CSS 官方兼容说明将 v4 基线列为 Chrome 111、Safari 16.4、Firefox 128。迁移计划采用不低于 Chrome/Edge 111、Safari/iOS Safari 16.4、Firefox 128 的最低支持目标；Stage 1 期间需核对班级实际用户设备需求，Stage 6 在这些最低版本及当前稳定版本上验收。低于该基线不承诺 Tailwind 4 支持。依赖组件若要求更高基线，需在锁定版本和验收矩阵中显式记录。参考：[Tailwind CSS Compatibility](https://tailwindcss.com/docs/compatibility)。

## 3. 当前实现调查（基线：`main@886b4ed`）

### 3.1 目录、页面入口与构建

- 前端源文件位于 `history/`：多个独立 HTML 入口，分开的 CSS 文件及原生 JavaScript ES modules；目前没有 Vite、React、TypeScript 或前端框架构建。
- 页面入口实际包括 `index.html`、`login.html`、`account.html`、`submit.html`、`admin.html`、`editorial.html`、`contribute.html`、`joinus.html`、`guide.html`、`disclaimer.html`。其中 `editorial.html` 需有 `embedded=1` 或 `own=1` 参数才开放；未授权入口会回到首页。
- 首页入口 `history/index.html` 依序载入静态 `data.js`、`auth.js` 和 `js/core/main.js`，并保留全局 `historyData`、`extraHistory`、`dramaHistory`、`characters` 等变量。页面和模块之间仍有 `window` 全局函数/状态、直接 DOM 读写、事件监听和动态 HTML 生成。`admin.js`、`editorial.js` 承载较多业务交互。
- CSS 已按 base/layout/components/effects 分目录，另有账户、管理、编辑工作台和博物馆主题样式；当前仍存在页面级规则、多个响应式断点及旧样式并存。
- 根目录 npm 项目用于 lint、构建安全扫描和测试。`build:pages:development`、`build:pages:release` 通过 `scripts/build-pages.mjs` 将 `history/` 复制至 `dist/development` 或 `dist/release`。现有 Pages 外部配置/域名和实际已部署版本不在仓库内，本次没有读取生产环境。

### 3.2 已实现业务与信息架构

当前页面和 API 代码覆盖以下能力，迁移清单不得按旧 `features.md` 的简化条目遗漏：

1. **班史阅览：** 正史、外史、戏史、按六个学期浏览、最新史事、时间线/网格排布、日期/人物数/正文长度排序、详情弹窗、阅读版本、注释/史评、史事关联、人物关联、分享图、随机品读。
2. **发现与统计：** 搜索及日期/分类等筛选、统计图表及文字摘要、人物关系图谱及导出。
3. **阅读栏目：** 人物列传、委员会史、专题史、大事年表、纪念日；列传含本人编辑及修订记录，栏目支持发布状态、等级及关联内容。
4. **账户：** 登录、注册、班级身份激活、会话校验、密码修改、本人投稿及本人列传入口。
5. **投稿及编纂：** 素材投稿、素材整理及采纳反馈；史事草稿、编辑、提交审核、审核通过/退回、发布；阅读版本管理、默认版本、史事关系及栏目编辑。
6. **管理：** 用户/角色/访问等级、班级名册核验和导入、史事权限等级批量管理、人物、审核、审计日志、系统配置和首页默认学期。
7. **信息页面：** 投稿说明、加入我们、使用指南、免责声明。

具体字段、状态机和业务约束以当前 API 路由及 [MCP API 契约](../api/class-history-mcp-contract.md)为准；MCP 适配器不在本仓库，契约文档不证明线上 MCP 的部署状态。

### 3.3 路由、URL 与浏览器历史

当前首页通过查询参数恢复页面状态，`controls.js` 使用 `pushState`/`replaceState` 并响应 `popstate`。现有链接和状态包括：

| 参数 | 当前语义 |
| --- | --- |
| `view` | `zhengshi`、`grade`、`latest`、`waishi`、`xishi`、`characters`、`stats`、`biographies`、`committee`、`timeline`、`topics` |
| `grade` | `grade` 视图学期：七上、七下、八上、八下、九上、九下 |
| `sort`、`order` | 人物排序类型（popularity/alphabet/descLength）及升降序 |
| `recordSort`、`recordOrder` | 史事排序（date/characters/length）及升降序 |
| `layout` | `grid` 或默认时间线 |
| `reading`、`readingId` | 阅读栏目中的条目深链 |
| `readingRecord`、`readingPerson` | 史事详情/人物阅读深链；阅读抽屉 push/replace 状态支持浏览器前进后退 |
| `year`、`semester`、`source` | 编辑工作台年表筛选，并写回 URL |
| `redirect` | 登录成功后的同源跳转目标；当前实现限制为同源 HTTP(S) |
| `embedded`、`own`、`tab` | 编辑工作台嵌入/本人编辑入口及栏目选择 |

首页导航、搜索、弹窗阅读和后台目前并非统一 Router 管理；搜索弹窗状态也不都写入 URL。迁移需先从 `tests/url-regression.cjs`、`tests/static-links.test.mjs` 和当前代码补全实际有效的历史链接清单，保留 `.html` 入口的可访问性及上述参数语义，并验证非法/缺省参数的回退行为。

### 3.4 API、数据、认证和权限边界

- 前端请求同源 `/api/*`。运行服务包括 `worker/src/` Cloudflare Worker 和 `functions/_lib/` Pages Functions 镜像；当前两个业务路由实现逐文件相同，入口层不同。`functions/api/[[path]].js` 与 Worker 入口进行路由分发。
- API 由 D1 binding `DB` 提供数据。路由域包括 auth/session、records/versions/review/relations、characters、materials、users/config/logs、roster/access level、committee-history、biographies/revisions、topics、timeline、commemorations、plugin credentials/revoke session。MCP 通过现有业务 API 工作；前端不可直连 D1，也不可复制后端业务/授权逻辑。
- 当前登录 token、用户身份存于浏览器 `localStorage`，主站和旧管理页使用不同 token key；API 客户端分散在 `auth.js`、`reading-sections.js`、`editorial.js`、管理代码中。路由级权限只是入口和界面展示，Worker/Pages API 按当前账号、角色、资源所有权、访问等级和修订号执行授权。角色层级和史事访问等级是两套不同约束。
- 数据读写有状态机、版本与修订号、幂等键、`If-Match` 冲突响应等契约。列传/名册和受限史事含敏感访问边界。详细响应结构需以 handler、API 契约和合成数据测试为准，迁移不得以“旧 UI 这么显示”为接口依据。
- 首页 API 加载当前并行读取已发布史事与人物。`data.js` 保留 16 条公开旧档案作为旧版本数据；API 故障时当前 `auth.js` 会清空该静态数据，避免继续展示后来升为受限等级的旧副本。此拒绝过期/受限数据行为必须保留。

### 3.5 样式、组件、动画和响应式

- 已有颜色、字体、圆角、阴影和动效变量集中在 `history/css/base/base.css`，以博物馆米白/墨色/朱红为主，另含深色模式；Noto Serif SC 系列用于展示文字，Noto Sans SC 系列用于界面。现有圆角约 4/8/12px，动效常用 160/220ms。
- 目前没有正式组件库。图表、关系图、分享截图使用 Chart.js、vis-network、html2canvas 外部 CDN 源码按需载入；另有动态加载、手写弹窗/表单/通知/卡片和 CSS 动画。布局断点包含 600、700、768px 等，不完全统一。
- 有 `prefers-reduced-motion` 样式和键盘/焦点改进，但可访问性仍有需登录后或使用辅助技术人工复核的路径。纯视觉瑕疵参见 `design-qa.md`、`docs/qa/2026-11-20-remediation.md`；这些旧 QA 记录中“待验证”状态需在后续相关模块验收时按当前代码重新核对。

### 3.6 CI、测试、部署及产物安全

- `.github/workflows/ci.yml` 在 `main` push 和 PR 上安装依赖并运行 `npm run check`。单独的 `editorial-cross-engine.yml` 在指定前端路径变化的 PR 上跑编辑工作流及合成数据 UI 矩阵，并安装 Chromium/Firefox/WebKit。其 Node 设置为 22，而根 `package.json` 声明 Node `>=24.15.0`，两者基线不一致，须在基础架构阶段统一。
- 仓库有 Node 单元/API 集成、安全产物、静态链接测试，以及 Playwright 浏览器烟测、URL、交互、失败、登录、编辑工作流、组件、视觉对比脚本。当前 `npm run check` 不包含所有浏览器脚本；完整浏览器覆盖不是每次 CI 的默认结果。测试主要以合成 API/数据库为主。现有前端工作流没有单独的 React 构建/预览/生产切换 pipeline。
- 当前仓库没有可复现的前端加载性能基线、Vite 产物体积预算或首屏/移动端交互性能门槛。旧页面的截图和浏览器烟测不等同于性能测量；Stage 2 开始时要先建立可比较的 legacy 基线，之后再锁定数值预算。
- `scripts/build-pages.mjs` 的 release profile 将 `data.js` 替换为空壳，并要求旧公开档案数为 0，生成 `BUILD-MANIFEST.txt`、哈希及 `RELEASE-ARTIFACT-APPROVAL.txt`。`scripts/public-artifact.mjs` 会拒绝私有材料扩展名/名称及符号链接，并解析 `data.js` 检查记录等级、状态和名册凭据字段。
- 当前扫描器不是通用 JavaScript/CSS 产物隐私扫描：它不识别 Vite 的 entry/chunk/dynamic chunk/source map 结构，也不检查任意 bundle 文本中意外打包的私有记录/名册/凭据。Vite 迁移必须对最终发布目录（包括静态文件、所有 chunk、动态分包、压缩/映射源文件）升级检查；生产 source map 默认不得公开，确需使用时须存入受控私有位置并确认不进入 Pages 包。
- GitHub Actions CI 对 Worker 部署权限只读，未见仓库内生产部署工作流；Cloudflare Pages git integration、构建目录及审批门禁存在于仓库外。`docs/operations/class-history-v2-rollout.md` 记录了要求的 release 命令、人工核对和门禁，但没有证据表明线上配置已按文档运行。

## 4. 目标架构与目录规划

保留 `history/` 作为旧前端和回滚基线，第二阶段在仓库新增独立的 `frontend/` npm 项目，不在 React 迁移初期覆盖旧入口。`frontend/` 不加入根目录 npm workspace；React 应用源码、依赖树、lockfile 和 Vite 输出分别管理。Cloudflare Pages 的目标构建/目录在预览阶段验证，在第七阶段经批准切换。

```text
frontend/
  package.json
  package-lock.json
  index.html
  vite.config.ts
  tsconfig.json
  src/
    app/                 # 应用入口、Router/Query Provider、全局配置
    routes/              # TanStack Router 页面路由、页面级加载与边界
    features/            # 按领域组织 UI、hooks、schema 适配和领域状态
    components/
      ui/                # shadcn/ui 基础组件
      shared/            # 跨领域复用组件
    api/                 # 同源客户端、鉴权头、错误归一化、响应验证
    schemas/             # Zod 运行时数据校验
    types/               # 共享静态类型
    hooks/               # 可复用且跨领域 hooks
    lib/                 # 无 UI 的通用工具
    styles/              # Tailwind 入口、设计 token、全局主题
```

### 4.1 npm 项目边界与 CI 安装

- 采用独立 npm 项目，不采用 npm workspace。保留根目录 `package.json` 和 `package-lock.json` 管理旧前端 lint、现有测试及 Pages 产物检查；`frontend/package.json` 与 `frontend/package-lock.json` 独立管理 React 应用依赖。React 依赖不得加入根 lockfile，也不得依赖 workspace hoisting。
- 两个 `package-lock.json` 均纳入版本控制。改依赖时只在对应项目目录更新其 manifest 与 lockfile；CI、预览和 release 安装统一使用 `npm ci`，禁止用无 lockfile 约束的 `npm install` 作为 CI 安装步骤。
- 旧端检查 job 在仓库根目录执行根 `npm ci`，不安装 React 依赖；React job 的 working directory 设为 `frontend/` 并执行 `npm ci`、类型/构建/对应的 React 检查。需要同时验证旧端与 React 的 PR 才运行两个独立安装步骤；缓存 key 分别由根和 `frontend/package-lock.json` 生成。Pages React 构建只安装 `frontend/` 依赖，产物扫描仍覆盖最终发布目录。
- 这样在迁移期能独立复现两套构建与依赖，不把新依赖、安装脚本或 lockfile 变更意外引入旧端 CI；这只是规划决定，尚未新增前端包或改 CI。

`features/` 以实际边界拆分为 `records`、`characters`、`biographies`、`committee-history`、`topics`、`timeline`、`commemorations`、`search`、`statistics`、`relations`、`auth`、`account`、`contributions/materials`、`review`、`roster`、`user-management`、`access-control-display`。拆分以代码归属和稳定复用为准，不要求每个领域都机械建立相同层级文件，也不重复定义服务端规则。

架构原则：

1. TanStack Router 管页面、参数校验和适合分享/回放的 URL 状态；保留历史链接、查询参数、浏览器前进后退和深层链接。
2. TanStack Query 管服务端数据、缓存、重试状态、失效和刷新；UI 临时开关/表单输入等局部状态使用 React 原生状态。
3. TypeScript `strict` 提供静态类型；Zod 在 API 边界校验关键运行时响应/输入，不把校验当作后端授权。
4. 统一 API 客户端集中处理同源请求、身份头、响应解析、错误类型（401/403/404/409/428/5xx）和可观测性脱敏；组件不得重复实现认证、重试策略或错误转换。
5. 全部真实授权、受限数据过滤、修订冲突和业务状态规则仍由 Workers/Pages API 执行；MCP/API 契约保持稳定。
6. 路由/领域按需分割。统计、关系图、分享图和管理工作台按需载入，评估 bundle 体积和敏感数据流。
7. TanStack Query 的查询 key 纳入稳定的用户标识和本地 session/权限世代号，不含 token；受限 query cache 不做持久化，也不跨身份或权限世代复用。
8. 统一 API 客户端把 TanStack Query 提供的 `AbortSignal` 传入 `fetch`。登录建立新会话、退出登录、账户切换、重新验证发现账号/角色/访问等级变化时，先推进 session 世代，取消旧世代查询并中止关联在途读取，清除或移除旧身份/旧权限 query cache；在新身份重新通过 `/auth/me` 和必要的 API 请求校验前，隐藏受限 UI 和数据。收到相关 401/403 时同样拒绝显示旧数据并重新验证会话/权限。
9. 每个请求在开始时捕获 session 世代和身份；响应返回、进入组件状态或写入缓存前再次比较当前世代。若账户/权限已变、组件已卸载、路由已切换或请求已过期，则丢弃迟到响应，不得更新新用户缓存或闪现旧数据。除了取消 Query 外，界面使用请求代次/有效性检查兜住不支持取消或已完成的请求。
10. 中止客户端写请求不代表服务器回滚；账户或权限在写入期间变化时，不向新身份显示旧写入结果，也不以 abort 当作失败/未执行证明。需要恢复时按现有 `Idempotency-Key`、`If-Match` 与 API 契约，用原会话确认操作结果或在新会话重新读取后再处理，避免盲目重放。
11. API 失败不得渲染缓存中可能已过期的受限数据；任何前端缓存生命周期都不能延长服务端已撤销的访问权限。

## 5. 业务迁移清单

优先级表示依赖顺序：P0 为基础/安全前置，P1 为主要公开阅读，P2 为账户和编纂流程，P3 为非核心信息页及后续收尾。每行的验收要求将在对应实现阶段转为可执行用例。

| 模块 / 当前入口 | 迁移方式与依赖 | 复用价值 | 优先级及最低验收要求 |
| --- | --- | --- | --- |
| API 客户端、身份、缓存边界 | 统一迁移 `/api/*` 请求；保留 JWT 与错误/修订语义；不改变 API | 极高，所有模块依赖 | P0：401/403/404/409/428 分类正确；登录、退出、切换身份和权限变化会取消旧请求并清缓存；迟到响应不得写入状态/新身份缓存；API 故障无受限数据回退 |
| Router、应用壳、导航、主题 | 保留 10 个 HTML 路由语义并映射 SPA 路由/兼容入口；Provider 和全局错误页 | 极高 | P0：旧入口及直接深链可达；刷新、后退/前进、未知参数行为与规范一致 |
| 首页史事 | 迁移正史/学期、外史、戏史、最新、时间线/网格、排序、详情、版本、注释、评语、史事/人物关联 | 极高 | P1：所有公开 API 内容完整；排序/布局/学期 URL；详情字段与当前 API 一致 |
| 搜索与发现 | 迁移关键字、分类/日期等筛选、结果跳转、搜索空/错误状态 | 高 | P1：筛选组合、清除、详情跳转、键盘操作与旧语义一致；搜索不泄漏受限记录 |
| 人物及关系图谱 | 人物列表/排序/档案/关联；图谱与导出按需载入 | 中高，人物卡片和关系跨栏目复用 | P1：可见人物与关联过滤一致；图谱失败可恢复；移动布局和键盘替代操作可用 |
| 阅读栏目 | 列传、委员会史、专题、年表、纪念日/今日横幅，关联阅读及深链 | 高，详情阅读器/关联选择器复用 | P1：发布/撤回/等级过滤正确；reading 参数和浏览历史兼容；栏目加载失败不展示旧权限数据 |
| 统计、随机品读、分享、评注 | 图表/图谱/截图按需 chunk；保留纯本地评注语义 | 中 | P1：统计与图表数据一致；随机范围正确；分享图可用；本地数据仍只留在用户设备 |
| 认证、注册、激活、账户 | 登录/注册/激活/改密/自动登录/退出/投稿列表/本人列传 | 高，统一表单与通知 | P2：旧账号与当前登录路径兼容；token/用户状态隔离；同源 redirect；权限变更重新验证 |
| 投稿与素材管理 | 投稿表单、我的投稿、类型/状态、编委会采纳结果与审核 | 高，表单、校验、反馈复用 | P2：字段、作者隔离、状态工作流和错误响应符合 API；客户端不能自行改变服务端权限 |
| 史事编纂和审核 | 草稿/编辑/送审/通过/退回，版本管理、原文默认版本、关系、并发修订 | 高，编辑器、选择器、revision UI 复用 | P2：7 角色及所有权矩阵；原文与版本字段同步；If-Match/幂等键冲突可处理；不丢未保存内容 |
| 人物/栏目编辑管理 | 人物 CRUD、委员会史、列传修订、专题、年表、纪念日 | 高，领域编辑器/关系选择器复用 | P2：每个字段、关联、发布/隐藏/撤回及访问等级符合当前 API；审核审计保持 |
| 用户/权限/名册/系统管理 | 用户角色/停用/等级、名册导入/核验/撤销/人物绑定、批量史事等级、审计、配置 | 高但风险最高，依赖 API/安全层完成 | P2：每种高风险动作有后端拒绝与 UI 反馈；无名册或凭据进浏览器产物/日志；高等级角色特殊规则完整 |
| 信息页及兼容入口 | 投稿说明、指南、加入我们、免责声明、页面 nav 和已有链接 | 中 | P3：内容及链接可访问、无新虚假入口、移动阅读可用 |

任何真实业务功能、有效链接或 API 路由若在实施前有变化，须先更新本清单和验收要求；不得按旧文档中“8 项功能”缩减范围。

## 6. UI 与设计系统

迁移阶段遵守现有信息架构和视觉定位，不顺手调整已确认页面结构。全面视觉改版留在第五阶段。组件、颜色或交互变化若影响功能、权限、信息排序或史文可读性，须作为明确需求验收。

### 6.1 设计 token 初始基线

初始 token 以 `history/css/base/base.css` 实际值为迁移参考；最终值由第三阶段在视觉回归基线上确认。不能未经评审直接删除现有深色模式、对比度状态或减少动态效果。

| 令牌 | 当前基准/规划要求 |
| --- | --- |
| 颜色 | 米白 `#f4f4f1`、表面 `#fff`、柔灰 `#ecece7`、墨色 `#171714`、次墨 `#44453f`、弱文本 `#686963`、线条 `#d6d6cf`、朱红 `#a33a2a`、成功 `#2f6b4c`、警示 `#965c18`；统一语义色及暗色主题映射 |
| 字体 | 展示中文用 Noto Serif SC / Songti / SimSun fallback；界面用 Noto Sans SC / PingFang SC / Microsoft YaHei fallback；字号/行高需兼顾长文和密集管理表单 |
| 间距 | 统一采用 Tailwind spacing scale，先对照现有页面值建立映射；正文、卡片、表格、导航不得因 token 化无意压缩可读空间 |
| 圆角 / 阴影 | 现有基线圆角 4/8/12px；阴影分层保持克制，列表阅读内容优先清晰边界而非装饰 |
| 层级 | 建立导航、下拉、弹窗、通知等语义 z-index 清单，替代各样式文件散落数值 |
| 响应式 | 统一使用 Tailwind 默认 `sm 640 / md 768 / lg 1024 / xl 1280 / 2xl 1536px` 作为设计断点候选；检查当前 600/700/768px 特殊规则并逐项迁移。验收视口至少覆盖 320、390、640、768、1024、1440、1920px |
| 动画 | 只对有状态反馈价值的交互使用 Motion；采用现有约 160/220ms 快速/常规时长作基准，减少运动设置下关闭或简化非必要动效 |
| 组件状态 | 所有基础交互组件定义 default/hover/focus-visible/active/disabled/loading/error/success/empty；状态色达到可读对比度，键盘焦点清楚 |

### 6.2 组件使用规则

- shadcn/ui 作为基础组件体系；Tailwind CSS 4 为主样式工具，确有需要时使用少量原生 CSS，不叠加第二套通用 UI 框架。
- Prestige UI、Magic UI 只在明确的视觉或交互需求下按需引入，确认与 React 19、Tailwind 4、目标浏览器及无障碍要求兼容，并检查依赖体积/维护状态。
- Motion 统一管理适合动画引擎的状态过渡；避免重复 CSS/JS 动画实现和无意义装饰。Lucide React 统一功能图标。
- React Hook Form 只用于复杂表单；简单表单优先原生受控字段与 Zod 校验，不为形式重复抽象。
- 阅读内容优先文字、时间与关联信息；保持班史的数字史志/档案系统定位，兼顾阅读体验、现代感、信息密度和编委操作效率。

## 7. 兼容性与安全要求

### 7.1 功能及浏览器兼容

- 保留当前全部有效业务功能、页面入口、历史链接、URL 参数和浏览器历史行为；包含筛选、排序、搜索、打开/关闭阅读面板、关联跳转及后退/前进。
- Workers API、Pages Functions 镜像和现有 MCP 接口保持契约稳定；任何服务端/数据库变化超出本次迁移授权。
- 最低浏览器规划基线为 Chrome/Edge 111、Firefox 128、Safari/iOS Safari 16.4；自动化回归和真实最低版本验证是两项不同验收。CI 中 Playwright 使用固定版本的 Chromium、Firefox 与 WebKit build，主要保证可重复的路由、交互和回归覆盖。Playwright 的 `webkit` 是 WebKit 引擎测试构建，不是 Apple Safari，不能据此宣称 Safari 16.4、macOS Safari 或 iOS Safari 已通过。
- Stage 6 另设最低版本真实浏览器专项验证：在真实发行版 Chrome/Edge 111、Firefox 128、Safari 16.4（包括目标平台要求的 iOS Safari）逐一记录浏览器版本、操作系统/设备和结果；验证旧链接/刷新、登录、搜索筛选、详情/弹窗、历史前进后退、键盘/触摸、窄屏布局及核心表单。Playwright 可用于自动化这些检查的部分步骤，但只有明确记录被测真实浏览器的发行版和版本才计为最低版本通过；只跑 WebKit 或当前最新版均不能替代。若无法获得最低版本真实浏览器，则标为未验证并作为 Stage 6 发布阻塞项，不得声称最低版本兼容。
- 旧 `.html` 页面直达和外部链接需在预览域名通过 Pages fallback/redirect 验证。若路由重写改变外部链接行为，须保留显式映射并覆盖 404/刷新。

### 7.2 数据、身份及权限安全

- 生产史事数据只能由同源 API 动态提供，不得把记录、列传、名册、凭据或敏感配置写入 React 源码、静态资源、测试默认 fixture 或构建注入变量。
- 禁止生产/非公开史事、受限阅读版本、名册姓名/考试号、激活凭据、JWT 密钥及其他秘密进入任一 JavaScript/CSS bundle、动态分包、静态文件、HTML、source map、构建日志或公开清单。
- release 的公共数据应保持空回退壳；API 故障时拒绝展示可能已过期、升权或失效的内容。公开 release 中任何已缓存受限内容都须重新经 API 校验；查询缓存不跨账号/权限上下文复用。
- 退出登录、切换账户、停用账号或权限改变时，清理内存及 Query cache 并重新请求 `/auth/me`/必要数据；不得把 token 放进 URL、错误消息或日志。前端能力隐藏不等同授权。
- 所有实际授权、资源所有权和 access level 仍由 Workers 后端执行；不能把 API 数据过滤或客户端 schema 校验视为安全边界。
- 开发、预览和生产环境分别使用独立域名/配置/合成数据；开发/预览不得默认读取生产 D1 或生产名册。真实数据验证须经独立批准并按现行操作规范执行。

### 7.3 构建、产物和发布安全

- 保留 development/release 产物物理隔离、release 公开档案清除、release 文件清单、SHA-256 完整性、审批标记及生产审批门禁。
- Vite 配置不得以 `define` 注入秘密或敏感生产数据。生产 source map 默认不公开；若另行保存，产物必须确证不含敏感内容且不进入 Pages 发布目录。
- 将 `public-artifact` 检查升级为对 Vite 最终输出做全面扫描：入口、每个静态/动态 chunk、静态文件、CSS、HTML、source map（如被允许）、manifest 和压缩副本；阻断已知私有字段/凭据模式、生产数据特征或未经批准的公开映射。测试要有安全合成 canary，验证扫描对各分包和映射失败时 fail closed。
- 发布清单覆盖所有实际公开文件并可重复；将构建模式、commit、文件 SHA-256 和扫描结果纳入审批证据。不能因更换工具跳过 release 检查、门禁或回滚准备。
- 现有 [Pages release 流程](../operations/class-history-v2-rollout.md)说明仓库外 Pages 配置的重要约束。该文件以及 `worker/wrangler.toml` 中的当前明文配置需维护人复核；本次不修改或读取生产绑定。

## 8. 七阶段实施路线与授权边界

| 阶段 | 范围和完成门槛 | 当前状态/授权 |
| --- | --- | --- |
| **一、迁移准备** | 调查当前实现；建立迁移、技术债务、风险及验收清单；形成目标架构、兼容及安全规划。交付经审阅的正式规划文件。 | **已完成本次准备工作。** React 迁移尚未开始。 |
| **二、基础架构建设** | 在独立 npm 项目 `frontend/` 建 React 19/Vite/TS strict/TanStack Router/Query/Tailwind4/shadcn 基础；先测旧版性能基线，再确定并记录前端预算；建立独立预览构建；旧版仍可构建运行；锁定依赖并完成产物安全扫描接入。 | 尚未开始；需另行明确授权。 |
| **三、公共模块迁移** | 迁移应用壳、导航、会话/API 客户端、权限展示、主题、弹窗、通知、加载/错误状态和公共组件。 | 尚未开始；依赖第二阶段验收。 |
| **四、业务功能迁移** | 按本计划清单和依赖顺序迁移所有只读、账户、投稿、编纂、审核、管理模块；API/MCP 不变。 | 尚未开始；依赖公共模块和逐模块验收。 |
| **五、UI 优化** | 集中处理已记录 UI 瑕疵；统一 token/组件状态；改善移动端、交互一致性和必要动画；按需评估高级组件。 | 尚未开始；与迁移功能验收分别记录。 |
| **六、预览环境验收** | 独立预览域验证功能、权限、数据一致性、旧链接、响应式、浏览器、可访问性和构建产物安全；无高严重级遗留项，审阅回滚方案和发布审批证据。 | 尚未开始；只有达到门槛后才可申请生产切换。 |
| **七、生产切换** | 获得明确批准后将 Cloudflare Pages 生产前端切至 React；保留旧 release 及可执行回滚。新版本稳定并经批准后，另行清理旧版代码。 | 尚未开始；生产切换、清理旧前端均须独立批准。 |

各阶段只能执行其授权范围。阶段门槛未达到时停留在当前阶段并记录阻塞，不把文档、原型或测试 mock 描述为已迁移功能。

## 9. 技术债务、已知问题与迁移风险

| 事项 | 当前证据与风险 | 建议时点 |
| --- | --- | --- |
| 仓库跟踪的明文 Worker JWT 配置 | `worker/wrangler.toml` 的 `[vars]` 中存在 `JWT_SECRET` 明文值。它不应作为生产密钥；若曾被用于任何实际环境，应按授权的密钥轮换程序处理。配置当前还以 `*` 作为 CORS 缺省值，需核对部署环境是否显式覆盖。迁移不得复制该值或扩大其暴露面。 | 作为安全前置由维护人先核实配置用途/暴露并安排妥善轮换与 CORS 限定；本任务不改部署配置或轮换凭据。 |
| 投稿人可通过素材更新接口提交状态 | 当前 `materials/:id` 允许本人更新 `status`，而 API 契约描述的整理流程由 MaterialCollector 管理。需由业务维护人确认本人是否可改变 `organized/in_use/archived`；若不符合政策，属于独立 API 权限整改，不能靠 React 隐藏字段解决。 | React 投稿/素材管理开发前确认；如需修复单独授权后处理。 |
| 前端全局状态和重复请求层 | `auth.js` 使用 `localStorage` token/全局变量；首页、阅读栏目、编辑器和旧管理面板各自发请求并处理错误。React Query 的缓存/身份隔离策略是新增安全风险点。 | 第二阶段建立共用层，第三阶段先迁移；需专项账户切换测试。 |
| 旧首页兼容与动态 UI | 多页面入口、URL 状态、modal/DOM 代码和搜索状态不是同一 Router。漏掉 `reading*` 深链或 popstate 会破坏已分享链接/回退语义。 | 第一阶段补全历史链接样本；第二及第四阶段逐类覆盖。 |
| 历史静态 archive | `data.js` 当前含 16 条公开旧档案；release 会清空并保留空壳。今后若遗漏 release 模式、缓存或构建扫描，会重新暴露已升权/删除的数据。 | 从第二阶段持续作为阻断门禁，Stage 6 用 canary 证明。 |
| 产物扫描不覆盖 Vite bundle | 当前扫描可验证档案结构、受限等级/敏感名字段和禁止文件名/后缀，但不是任意 bundle/source map 泄露检测。Vite 会拆分/动态载入模块，扫单个入口或构建源目录不够。 | 第二阶段迁移 scanner 前置；未覆盖所有输出文件不得发布。 |
| Worker/Pages Functions API 双份实现 | 两个业务源目前逐文件一致，变更仍可能漂移；现行 API 集成测试覆盖两端。迁移期间仍要做契约回归，不能只连到其中一套 API。 | 第四阶段及 Stage 6 对两种后端运行相关契约矩阵。 |
| 文档索引落后实际代码 | `docs/project-knowledge/index.md`/架构/技术栈/功能等部分元数据仍指向 2026-05 或旧 commit，描述旧的静态 fallback、页面和工具；`CLAUDE.md` 也含不完整/过时的 API 和部署指引。此计划以当前代码为证，后续维护需再更新权威知识文档。 | 本次仅添加本规划索引；全面修订其它知识文档另行纳入维护任务。 |
| CI 运行时及浏览器覆盖不一致 | 主 CI 使用 Node 24；编辑跨浏览器 workflow 使用 Node 22，低于仓库 engine 声明。`npm run check` 不运行所有现有浏览器流程。 | 第二阶段对齐 Node 24.15+ 并按变更范围选择 Playwright 覆盖，不增加无目的全量运行。 |
| 页面 UI/无障碍未完全验证 | QA 文档多数问题记录为已修复，但登录后台所有工作流、真实屏幕阅读器、iOS 手势/保存及部分异常 URL 组合仍标为未验证；`design-qa.md` 为历史导航/图谱对照，不能替代新版 UI 验收。 | 按模块在 Stage 4/5/6 复查；旧问题先入清单，不以迁移顺手重设计。 |
| 生产环境状态不在本仓库 | Pages 域名/构建配置、部署审批、线上 Workers/D1/MCP 版本不受当前 Git 工作区验证。 | 第六阶段由维护人核对预览/生产绑定和发布审批，不能以本地或 CI 结果代替。 |

## 10. 测试、验收与发布标准

本次文档变更不运行无关业务测试。未来变更采用和实际风险匹配的检查，优先复用测试与 CI 结果，避免无目的全量或重复执行。

| 检查层 | 计划覆盖 |
| --- | --- |
| 类型/静态检查 | TS strict；ESLint；API schema 边界、路由输入与设计系统 lint；确保旧端现有检查继续适用直到退役 |
| 单元/组件 | URL 参数序列化/恢复、日期与状态映射、Zod 合同、权限展示纯函数、token/cache 生命周期、安全 HTML/史文解析；shadcn 基础交互、焦点和错误状态 |
| API/集成 | 复用现有 Worker/Pages Functions 合成 D1 适配器和 API 集成测试；覆盖成功/错误类型、角色/所有权/访问等级、revision/幂等、版本/关系/栏目过滤；确认未改 API 契约 |
| 端到端 Playwright 自动化 | 使用锁定的 Playwright 及其 Chromium、Firefox、WebKit 测试构建覆盖首页浏览与筛选、搜索/排序/URL/back-forward、史事及版本阅读、列传/栏目深链、登录/退出/账户切换、迟到响应、投稿/审核/管理工作流；可用合成服务端数据，不依赖生产名册/史事。Playwright WebKit 只算 WebKit 自动化覆盖，不算 Safari 验收 |
| 最低版本真实浏览器专项 | 在实际 Chrome/Edge 111、Firefox 128、Safari 16.4/iOS Safari 目标版本记录设备/OS/浏览器完整版本和验证结果；覆盖核心历史链接、认证、阅读、浏览器历史、触摸和布局。无法取得最低版本真实浏览器时保留为未通过的发布门槛，不能由 Playwright WebKit 替代 |
| 响应式与无障碍 | 自动化与人工检查宽度至少 320/390/640/768/1024/1440/1920px；键盘、焦点、减少动态效果、主要无障碍语义；移动端另按真实设备覆盖触摸目标与核心操作 |
| 性能基线及预算 | Stage 2 在相同页面、合成数据、浏览器/设备、CPU/网络配置下测量 legacy 与 React 初版：完整 release 产物及首屏 HTML/JS/CSS、字体/资源传输量（含原始、gzip/brotli）、初始 JS 执行/长任务、route chunk 和最大动态 chunk、FCP、首屏主要内容可见时间/LCP、INP 和 CLS；分别对冷/暖缓存重复采样并保存报告。先据 legacy 实测值及明确记录的 React 基础运行时开销，冻结整体/各路由首屏传输、JS/CSS、异步 chunk、FCP/LCP/INP/CLS 的数值上限；预算表不得留空或仅写“优化”，任何超限须记录原因并经阶段评审明确接受后才可继续。数值在测量前不虚构，本计划不预设任意 KB/ms 阈值 |
| 移动端交互性能 | 在选定的真实中端移动设备和真实最低版本浏览器，以固定合成数据测量搜索输入/筛选、打开/关闭史事详情、栏目切换及 back/forward 的输入到下一帧反馈、主线程长任务和滚动流畅度；用相同设备/条件对比 legacy 基线。Stage 2 冻结可重复的数值门槛，Stage 4/5/6 按模块回归，关键交互不得比经批准的 baseline-relative 上限退化 |
| 产物安全 | 对 release 最终目录全部文件及所有 bundle/chunk/map 扫描；release 不含静态生产史事、名册、凭据/密钥；manifest 与哈希可复核；Canary 必须触发 fail closed |
| 发布/回滚 | 独立预览环境与生产配置隔离；验证旧 `.html` URL、Pages fallback、API/MCP 稳定；留存前一版 release/部署 id，演练切回旧 Pages 版本并确认 D1/API 无需回滚 |

每个业务模块需通过正向流程、拒绝授权、空/加载/异常状态和关键 URL 检查；拒绝路径以 API 响应为准。浏览器检查不能替代后端权限验证，生产产物扫描也不能证明生产 D1/Cloudflare 绑定正确。

## 11. 发布切换、回滚与旧架构退役

1. 迁移开发和预览持续保持 `history/` 及现有 `build:pages:release` 可用；React 预览产物另行输出到受控目录，避免混入现行 release。
2. 第六阶段由维护人在独立 Pages 预览环境验证 React 构建命令、输出路径、API 绑定、缓存策略、CORS、SPA fallback 和全部安全门禁。不能从前端测试默认连生产数据。
3. 只有业务、权限、历史链接、浏览器及产物安全验收全部通过，且生产配置/审批证据经维护人复核，才申请第七阶段。生产 Pages 切换需明确批准；本规划本身不是生产切换许可。
4. 切换前记录当前 Pages release/deployment 和文件清单摘要，保留旧版构建及可执行的 Pages 回滚办法。切换后发现权限/数据泄露、历史深链失效或重大业务回归时优先回滚到旧 release，不通过关闭 API 安全门槛、恢复敏感静态数据或修改 D1 掩盖问题。
5. 回滚后重新核对线上入口/缓存和 API 版本，记录故障及修复；React 版本须在预览中复验后再次申请切换。
6. 旧版前端代码只在新版本稳定、回滚不再依赖该代码且取得单独明确批准后清理；不删除 D1 数据、Worker/Pages API 或 MCP 适配器作为旧 UI 退役的一部分。

## 12. 正式迁移启动前待解决事项

- 维护人核实 `worker/wrangler.toml` 跟踪的 JWT 配置是否曾用于真实环境，并按授权安排密钥处理；明确部署环境最终 CORS origin。该事项在解决前不得复制到 React 构建/环境变量。
- 班级维护人确认最低浏览器基线可接受；Tailwind 4 要求已明确为 Chrome/Edge 111、Firefox 128、Safari/iOS Safari 16.4 或以上。
- 班级维护人确认素材提交者是否可以更新内部 `status`；若不可以，在 React UI 工作前单独修订并验证 API 权限。
- 明确现有 Pages 正式/预览项目配置、旧链接实际来源、生产审批责任人及回滚操作人；这些均未从当前仓库证明。
- 与现有 MCP 服务维护人确认其线上版本/调用 API 契约。MCP 不属于本仓库，前端迁移期间不得要求 MCP 直连 D1 或切换接口。
- Stage 2 按第 4.1 节使用独立 npm 项目、独立 lockfile 和分开的 CI `npm ci` 安装，保持根目录旧端检查和 Node 24.15+ 基线一致。
- Stage 2 需生成 legacy/React 可比较的性能基线报告并冻结首屏资源体积、异步分包、LCP/INP/CLS 及移动端交互的具体数值预算；仓库当前没有这些测量值，本次只规定测量方法和验收门槛，不编造阈值。预算未形成、未评审前不得将 Stage 2 标记完成。

完成上述确认不自动授权第二阶段；第二阶段仍需另行明确批准。本文件记录的当前进度为：**第一阶段迁移准备已完成，尚未实施 React 迁移。**
