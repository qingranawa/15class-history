---
last_updated: 2026-12-17
status: historical-plan-superseded-by-2026-12-17-takeover-audit
baseline_branch: main
baseline_commit: 886b4ed3c154f4216ac194651843ee90160cfb89
---

# 班史 2.0 React 架构迁移准备与规划

> **2026-12-17 接管审计状态（优先于下文历史快照）：** PR #19 实际为 **CLOSED**（其说明指向 #24，并非 Open）；#24（merge commit `077eb43…`）与 #26（merge commit `5301a0ec259b558a847737ff7e130270c051e501`）已合并，main 已包含三至五阶段实现。七阶段最新真实进度、验收证据、缺陷与外部阻塞以 [接管审计报告](../qa/react-migration-takeover-audit.md) 和 [阶段验收报告](../qa/react-migration-stage-acceptance-2026-12-17.md) 为准；下文 §8 及各处“PR #19 Open / 第四阶段未开始 / main@a43eafc”等均为历史记录，不再代表当前状态。用户随后明确批准；PR #27 已合并为 `279b002…`，生产部署 `0162a167…` 已切换 React，安全整改与回滚演练已完成（见审计 §12 与阶段验收报告）；旧资源退役尚未另行批准。

> **状态说明：** 第一阶段（迁移准备）已完成。第二阶段 PR #19 仍为实施中/待验收；最低版本批准与实测、真实设备以及安全/发布/MCP 责任人确认未关闭。按独立授权，第三阶段第一批 PR #22、第二批 PR #23 和第三批 PR #24 已依序提交为 stacked PR。新修复已传播至整条 PR 链，但最新正式 Actions job 未获得 runner，故不能视为通过；不表示第二阶段已验收，也不授权第四阶段或生产切换。

## 1. 目标、范围与决策状态

目标是在保留班史 2.0 现有业务、API、权限和发布安全边界的前提下，将当前多页面原生 HTML/CSS/JavaScript 前端逐步迁移为按业务领域组织的 React SPA。迁移与全面视觉改版分开实施：迁移先保持信息架构、功能、交互语义和博物馆档案式视觉定位；已记录的纯视觉问题集中留待 UI 优化阶段处理。

本规划区分三种状态：

| 状态              | 含义                                                                                   |
| ----------------- | -------------------------------------------------------------------------------------- |
| **已批准**        | 本文件第二节列出的技术选型，核心选型不得在实施中自行替换。                             |
| **已调查**        | 有当前仓库代码或配置证据的现状；不以旧规划代替代码。                                   |
| **待落实/待验收** | 后续阶段必须完成的工作。目录、兼容范围和验收项是实施规划，不代表代码已经具备这些能力。 |

第一阶段的调查和规划交付见本文件历史基线。当前第二阶段仅建设独立 React 工程基础、开发/预览构建、产物检查、CI 与性能基线；不迁移业务页面，不改变信息架构，不修改 Workers、D1、MCP、API 契约或生产 Pages 配置，不删除旧前端。执行和验证现状见 [React foundation 实施记录](react-foundation.md)。

## 2. 已批准的完整技术栈

以下选型已经批准，不在本规划中重新决策。正式实施时选用彼此兼容且维护状态良好的稳定版本，并提交 npm lockfile 锁定依赖；版本升级按单独变更评审。

| 领域                | 已批准选型                                                          |
| ------------------- | ------------------------------------------------------------------- |
| 前端架构            | 前后端分离、按业务领域模块化的 SPA                                  |
| UI 框架 / 语言      | React 19 / TypeScript，`strict` 模式                                |
| 构建                | Vite                                                                |
| 路由 / 服务端数据   | TanStack Router / TanStack Query                                    |
| CSS / 基础组件      | Tailwind CSS 4 / shadcn/ui                                          |
| 高级组件            | Prestige UI、Magic UI；只有明确需求时按需引入                       |
| 动画 / 校验         | Motion / Zod                                                        |
| 表单 / 图标         | React Hook Form（复杂表单按需引入）/ Lucide React                   |
| 包管理 / 浏览器测试 | npm / Playwright                                                    |
| 保留服务            | Cloudflare Pages、Cloudflare Workers、Cloudflare D1 及现有 MCP 服务 |

不引入 Next.js、Redux、Zustand、微前端或缺乏明确业务需求的其他架构/依赖。全局交互状态优先使用 React 原生状态及组合；只有实际跨域需求成立时再提出新方案。任何核心选型变更须另行批准。

Tailwind CSS 官方兼容说明将 v4 基线列为 Chrome 111、Safari 16.4、Firefox 128。当前最低支持建议为 Chrome/Edge 111、Firefox 128、Safari/iOS Safari 16.4 或更新版本；这仍是待班级维护人批准的兼容承诺，低于该基线不承诺 Tailwind 4 支持。`frontend/vite.config.ts` 的 JS/CSS 构建目标已按此候选下限显式设置；该 target 只约束构建输出，不提供运行时 API polyfill，也不代表这些浏览器已实测或获得维护人批准。Stage 6 在批准的最低版本及当前稳定版本上验收。Playwright WebKit 不等同 Apple Safari。依赖组件若要求更高基线，需在锁定版本和验收矩阵中显式记录。参考：[Tailwind CSS Compatibility](https://tailwindcss.com/docs/compatibility)。

## 3. 当前实现调查（基线：`main@886b4ed`）

### 3.1 目录、页面入口与构建

- 前端源文件位于 `history/`：多个独立 HTML 入口，分开的 CSS 文件及原生 JavaScript ES modules；目前没有 Vite、React、TypeScript 或前端框架构建。
- 页面入口实际包括 `index.html`、`login.html`、`account.html`、`submit.html`、`admin.html`、`editorial.html`、`contribute.html`、`joinus.html`、`guide.html`、`disclaimer.html`。其中 `editorial.html` 需有 `embedded=1` 或 `own=1` 参数才开放；未授权入口会回到首页。
- 首页入口 `history/index.html` 依序载入静态 `data.js`、`auth.js` 和 `js/core/main.js`，并保留全局 `historyData`、`extraHistory`、`dramaHistory`、`characters` 等变量。页面和模块之间仍有 `window` 全局函数/状态、直接 DOM 读写、事件监听和动态 HTML 生成。`admin.js`、`editorial.js` 承载较多业务交互。
- CSS 已按 base/layout/components/effects 分目录，另有账户、管理、编辑工作台和博物馆主题样式；当前仍存在页面级规则、多个响应式断点及旧样式并存。
- 根目录 npm 项目用于旧前端 lint、构建、安全扫描和测试。`build:pages:development`、`build:pages:release` 通过 `scripts/build-pages.mjs` 将 `history/` 复制至 `dist/development` 或 `dist/release`；Stage 2 已分别重跑两种旧端构建，仍独立于 `frontend/dist`。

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

| 参数                             | 当前语义                                                                                                                  |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| `view`                           | `zhengshi`、`grade`、`latest`、`waishi`、`xishi`、`characters`、`stats`、`biographies`、`committee`、`timeline`、`topics` |
| `grade`                          | `grade` 视图学期：七上、七下、八上、八下、九上、九下                                                                      |
| `sort`、`order`                  | 人物排序类型（popularity/alphabet/descLength）及升降序                                                                    |
| `recordSort`、`recordOrder`      | 史事排序（date/characters/length）及升降序                                                                                |
| `layout`                         | `grid` 或默认时间线                                                                                                       |
| `reading`、`readingId`           | 阅读栏目中的条目深链                                                                                                      |
| `readingRecord`、`readingPerson` | 史事详情/人物阅读深链；阅读抽屉 push/replace 状态支持浏览器前进后退                                                       |
| `year`、`semester`、`source`     | 编辑工作台年表筛选，并写回 URL                                                                                            |
| `redirect`                       | 登录成功后的同源跳转目标；当前实现限制为同源 HTTP(S)                                                                      |
| `embedded`、`own`、`tab`         | 编辑工作台嵌入/本人编辑入口及栏目选择                                                                                     |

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

- `.github/workflows/ci.yml` 在 `main` push 和 PR 上以根目录 `npm ci` 运行旧端 `npm run check`。单独的 `editorial-cross-engine.yml` 在指定前端路径变化的 PR 上跑编辑工作流及合成数据 UI 矩阵，并安装 Chromium/Firefox/WebKit。Stage 2 已将两者及 React 专项工作流统一固定至 Node 24.15.0；React CI 只在 `frontend/` 执行独立 `npm ci`、构建、安全预算和基础 Playwright 检查。
- 仓库有 Node 单元/API 集成、安全产物、静态链接测试，以及 Playwright 浏览器烟测、URL、交互、失败、登录、编辑工作流、组件、视觉对比脚本。当前 `npm run check` 不包含所有浏览器脚本；完整浏览器覆盖不是每次 CI 的默认结果。测试主要以合成 API/数据库为主。现有前端工作流没有单独的 React 构建/预览/生产切换 pipeline。
- Stage 2 已新增可复现的五轮 Chromium 冷/暖缓存基线脚本和报告，详见 [性能基线及预算](../qa/react-foundation-performance-baseline.md)。React foundation 不含真实页面，故自身 FCP/LCP/CLS/INP 及业务动态分包不可测；只冻结当前基础壳产物预算，并将首页/业务路由和真实设备的性能门槛保留为阶段验收项。
- `scripts/build-pages.mjs` 的 release profile 将 `data.js` 替换为空壳，并要求旧公开档案数为 0，生成 `BUILD-MANIFEST.txt`、哈希及 `RELEASE-ARTIFACT-APPROVAL.txt`。`scripts/public-artifact.mjs` 会拒绝私有材料扩展名/名称及符号链接，并解析 `data.js` 检查记录等级、状态和名册凭据字段。
- 旧扫描器仍只负责旧 Pages release；React 另有递归产物扫描，检查所有公开文件及入口/普通/动态 chunk/source map 内容，拒绝 source map 发布、数据文件、已知凭据/名册/受限级别模式和 canary，并重验清单 SHA-256。扫描器不能识别未知形式的任意私有文本，仍须结合空静态数据和 API-only 生产数据原则。React 扫描/预算只接入新 CI，未更改 Pages 发布配置。
- GitHub Actions CI 对 Worker 部署权限只读，未见仓库内生产部署工作流。Cloudflare 只读核对确认 Pages 项目 production branch 为 `main`，当前配置的根目录和 build command 为空、output directory 为 `history`；最新成功 production deployment 对应 `main@a43eafc`。目前未核实该目录产物如何经过现有 release 清理/审批、预览与生产是否使用同一发布门禁及回滚操作人；不得因 React CI 通过推断 Pages 生产发布已受同等扫描保护。

### 3.7 部署配置及安全待确认项（只读核验：2026-12-12）

- Cloudflare Worker 当前绑定 `JWT_SECRET` 为 `plain_text`，`CORS_ORIGIN` 为 `plain_text` 且值为通配符 `*`。Cloudflare Pages 的 preview 和 production 环境也都配置这两个变量，元数据类型均为 `plain_text`，CORS 同为通配符。密钥/CORS 值不写入此文档或构建；现有明文 `worker/wrangler.toml` 只作为仓库风险证据，不复制到 React 环境。是否已被实际凭据使用、轮换方案、最终允许的 CORS origin 仍需负责人确认与单独授权整改。
- Pages 当前 output directory `history` 与仓库 release build 输出 `dist/release` 不同，Cloudflare 项目元数据中 build command 为空；实际部署 artifact 是否已清理静态 archive、是否执行文件扫描及审批，需 Pages 发布负责人核对。Stage 2 不改项目设置、不触发部署。
- `worker/src/routes/materials.js` 的本人素材更新路径允许请求体覆盖 `status`；MaterialCollector 角色检查只在专门的 decision 路由。该行为与素材整理责任描述存在差异，业务维护人需确认提交者是否能设置 `organized`、`in_use` 或 `archived`；如不允许，应另行授权 API 权限整改，不能靠 React 隐藏控件补偿。
- 最低浏览器目标已明确为 Chrome/Edge 111、Firefox 128、Safari/iOS Safari 16.4；当前尚未取得最低发行版实机验证，也未取得班级设备使用情况确认。此目标不代表 Stage 2 已验证兼容。
- Worker 与 Pages Functions 的 `withAuth`/`pluginScope` 镜像分别位于 `worker/src/middleware.js` 和 `functions/_lib/middleware.js`：插件凭据校验摘要、撤销/过期状态、路由 scope 与账号停用状态；MCP 契约要求适配器只调用 `/api/*` 并复用 Worker/Pages 的 API 权限语义，禁止直连业务 D1（见[班史 MCP API 契约](../api/class-history-mcp-contract.md)）。这只证明仓库代码和契约，不证明外部 MCP Site 的已部署版本或真实线上调用。仓库未找到 CODEOWNERS/CONTRIBUTING 责任人名单；后续需按安全整改登记中的 Worker/Cloudflare、素材权限、Pages 发布和 MCP 维护角色取得负责人的具体确认。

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
- 旧端检查 job 在仓库根目录执行根 `npm ci`，不安装 React 依赖；React job 的 working directory 设为 `frontend/` 并执行独立 `npm ci`、类型/构建/专项检查。PR 若同时改旧端和 React，会分别安装两套依赖；缓存 key 分别由根和 `frontend/package-lock.json` 生成。React 产物扫描不替代旧 Pages scanner。
- Stage 2 已建立独立 `frontend/package.json` 与 `frontend/package-lock.json`，未加入 npm workspace；React 包未写入根 lockfile。根 CI、旧浏览器工作流和 React 专项工作流均固定 Node 24.15.0，两个项目声明最低 Node `>=24.15.0`。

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

| 模块 / 当前入口            | 迁移方式与依赖                                                                            | 复用价值                             | 优先级及最低验收要求                                                                                                                          |
| -------------------------- | ----------------------------------------------------------------------------------------- | ------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------- |
| API 客户端、身份、缓存边界 | 统一迁移 `/api/*` 请求；保留 JWT 与错误/修订语义；不改变 API                              | 极高，所有模块依赖                   | P0：401/403/404/409/428 分类正确；登录、退出、切换身份和权限变化会取消旧请求并清缓存；迟到响应不得写入状态/新身份缓存；API 故障无受限数据回退 |
| Router、应用壳、导航、主题 | 保留 10 个 HTML 路由语义并映射 SPA 路由/兼容入口；Provider 和全局错误页                   | 极高                                 | P0：旧入口及直接深链可达；刷新、后退/前进、未知参数行为与规范一致                                                                             |
| 首页史事                   | 迁移正史/学期、外史、戏史、最新、时间线/网格、排序、详情、版本、注释、评语、史事/人物关联 | 极高                                 | P1：所有公开 API 内容完整；排序/布局/学期 URL；详情字段与当前 API 一致                                                                        |
| 搜索与发现                 | 迁移关键字、分类/日期等筛选、结果跳转、搜索空/错误状态                                    | 高                                   | P1：筛选组合、清除、详情跳转、键盘操作与旧语义一致；搜索不泄漏受限记录                                                                        |
| 人物及关系图谱             | 人物列表/排序/档案/关联；图谱与导出按需载入                                               | 中高，人物卡片和关系跨栏目复用       | P1：可见人物与关联过滤一致；图谱失败可恢复；移动布局和键盘替代操作可用                                                                        |
| 阅读栏目                   | 列传、委员会史、专题、年表、纪念日/今日横幅，关联阅读及深链                               | 高，详情阅读器/关联选择器复用        | P1：发布/撤回/等级过滤正确；reading 参数和浏览历史兼容；栏目加载失败不展示旧权限数据                                                          |
| 统计、随机品读、分享、评注 | 图表/图谱/截图按需 chunk；保留纯本地评注语义                                              | 中                                   | P1：统计与图表数据一致；随机范围正确；分享图可用；本地数据仍只留在用户设备                                                                    |
| 认证、注册、激活、账户     | 登录/注册/激活/改密/自动登录/退出/投稿列表/本人列传                                       | 高，统一表单与通知                   | P2：旧账号与当前登录路径兼容；token/用户状态隔离；同源 redirect；权限变更重新验证                                                             |
| 投稿与素材管理             | 投稿表单、我的投稿、类型/状态、编委会采纳结果与审核                                       | 高，表单、校验、反馈复用             | P2：字段、作者隔离、状态工作流和错误响应符合 API；客户端不能自行改变服务端权限                                                                |
| 史事编纂和审核             | 草稿/编辑/送审/通过/退回，版本管理、原文默认版本、关系、并发修订                          | 高，编辑器、选择器、revision UI 复用 | P2：7 角色及所有权矩阵；原文与版本字段同步；If-Match/幂等键冲突可处理；不丢未保存内容                                                         |
| 人物/栏目编辑管理          | 人物 CRUD、委员会史、列传修订、专题、年表、纪念日                                         | 高，领域编辑器/关系选择器复用        | P2：每个字段、关联、发布/隐藏/撤回及访问等级符合当前 API；审核审计保持                                                                        |
| 用户/权限/名册/系统管理    | 用户角色/停用/等级、名册导入/核验/撤销/人物绑定、批量史事等级、审计、配置                 | 高但风险最高，依赖 API/安全层完成    | P2：每种高风险动作有后端拒绝与 UI 反馈；无名册或凭据进浏览器产物/日志；高等级角色特殊规则完整                                                 |
| 信息页及兼容入口           | 投稿说明、指南、加入我们、免责声明、页面 nav 和已有链接                                   | 中                                   | P3：内容及链接可访问、无新虚假入口、移动阅读可用                                                                                              |

任何真实业务功能、有效链接或 API 路由若在实施前有变化，须先更新本清单和验收要求；不得按旧文档中“8 项功能”缩减范围。

## 6. UI 与设计系统

迁移阶段遵守现有信息架构和视觉定位，不顺手调整已确认页面结构。全面视觉改版留在第五阶段。组件、颜色或交互变化若影响功能、权限、信息排序或史文可读性，须作为明确需求验收。

### 6.1 设计 token 初始基线

初始 token 以 `history/css/base/base.css` 实际值为迁移参考；最终值由第三阶段在视觉回归基线上确认。不能未经评审直接删除现有深色模式、对比度状态或减少动态效果。

| 令牌        | 当前基准/规划要求                                                                                                                                                                              |
| ----------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 颜色        | 米白 `#f4f4f1`、表面 `#fff`、柔灰 `#ecece7`、墨色 `#171714`、次墨 `#44453f`、弱文本 `#686963`、线条 `#d6d6cf`、朱红 `#a33a2a`、成功 `#2f6b4c`、警示 `#965c18`；统一语义色及暗色主题映射        |
| 字体        | 展示中文用 Noto Serif SC / Songti / SimSun fallback；界面用 Noto Sans SC / PingFang SC / Microsoft YaHei fallback；字号/行高需兼顾长文和密集管理表单                                           |
| 间距        | 统一采用 Tailwind spacing scale，先对照现有页面值建立映射；正文、卡片、表格、导航不得因 token 化无意压缩可读空间                                                                               |
| 圆角 / 阴影 | 现有基线圆角 4/8/12px；阴影分层保持克制，列表阅读内容优先清晰边界而非装饰                                                                                                                      |
| 层级        | 建立导航、下拉、弹窗、通知等语义 z-index 清单，替代各样式文件散落数值                                                                                                                          |
| 响应式      | 统一使用 Tailwind 默认 `sm 640 / md 768 / lg 1024 / xl 1280 / 2xl 1536px` 作为设计断点候选；检查当前 600/700/768px 特殊规则并逐项迁移。验收视口至少覆盖 320、390、640、768、1024、1440、1920px |
| 动画        | 只对有状态反馈价值的交互使用 Motion；采用现有约 160/220ms 快速/常规时长作基准，减少运动设置下关闭或简化非必要动效                                                                              |
| 组件状态    | 所有基础交互组件定义 default/hover/focus-visible/active/disabled/loading/error/success/empty；状态色达到可读对比度，键盘焦点清楚                                                               |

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

- 旧版 `dist/development` 与 `dist/release` 构建和 scanner 保持原样；React 输出隔离于 `frontend/dist`。新 scanner 递归检查所有输出，包括 `.js` 入口/动态 chunk、CSS、HTML、其它静态文件和 source map 内容；公开 `.map`、私有 canary/凭据/名册/受限级别特征、敏感数据文件名/后缀、符号链接均阻断构建。此扫描只覆盖已知特征，不能替代不嵌入生产数据的架构约束。
- React 生产 source map 关闭。Vite 构建后写入 `.vite/manifest.json`，安全 scanner 对其内容执行相同敏感信息扫描，并将它纳入 `BUILD-MANIFEST.txt` 的 SHA-256 文件清单；唯一允许的 JSON 输出路径是这个 Vite 依赖图。`RELEASE-ARTIFACT-APPROVAL.txt` 记录 scan 与清单 hash，并明确 `production-approval=not-granted`。CI 重验文件和 hash；没有设置 Cloudflare Pages 部署/生产批准动作。
- React 性能预算根据 Vite manifest 遍历入口的传递静态依赖、CSS 和资源；动态路由按动态入口及其新增静态依赖闭包统计，并检查所有 JS 均能归入首屏或动态依赖图，否则构建失败。首次加载总资源和最大动态路由预算均由实测构建计算。当前动态 chunk 仅用于旧入口兼容页和 not-found；各业务路由预算需随真实迁移页面的匹配 legacy 基线另行建立并验收。
- Cloudflare Pages 当前报告 output directory `history`、空 build command，与安全 release 流程文档中 `dist/release` 不同。发布负责人需单独确认实际上传来源、生产 archive 清理及审批/回滚证据；此项不属于本次修改生产配置的授权。

## 8. 七阶段实施路线与授权边界

| 阶段                 | 范围和完成门槛                                                                                                                                                                                                                                                                   | 当前状态/授权                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| -------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **一、迁移准备**     | 调查当前实现；建立迁移、技术债务、风险及验收清单；形成目标架构、兼容及安全规划。交付经审阅的正式规划文件。                                                                                                                                                                       | **已完成并由 PR #17 合并。**                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| **二、基础架构建设** | 在独立 npm 项目 `frontend/` 建 React 19/Vite/TS strict/TanStack Router/Query/Tailwind4/shadcn 基础；先测旧版性能基线，再确定并记录前端预算；建立独立预览构建；旧版仍可构建运行；锁定依赖并完成产物安全扫描接入。退出前需通过下文列出的真实设备、最低版本浏览器和责任人确认门槛。 | **PR #19 当前 HEAD `82b2dbf` 的新 React foundation/root CI runs #49122558521/#49122558561 均未获得 runner、无步骤日志；#22/#23/#24 的新 HEAD runs 同样未获 runner。前一正式 WebKit run #49119733570 在 PR #23 的 `light/768` 失败；test harness 已加入真实点击后的 `details.open` 等待，并以签名提交同步至所有后续分支，但最新 patch 尚无可用的正式 WebKit 结果。PR #19 保持 open。最低浏览器批准/专项实测、真实中端设备、安全/发布/MCP 责任人确认未完成，第二阶段不标记通过。** |
| **三、公共模块迁移** | 迁移应用壳、导航、会话/API 客户端、权限展示、主题、弹窗、通知、加载/错误状态和公共组件。                                                                                                                                                                                         | **PR #22 `feat/react-shell-compat` 交付 shell；PR #23 `feat/react-api-layer` 与 PR #24 `feat/react-session-cache` 同属第二批 API/query/session/cache 交付，按 #19 → #22 → #23 → #24 堆叠。PR #24 分支已实现主题、Dialog、Toast、加载/空/错误组件及 Provider 最小集成；本地目标测试、构建和非生产 React 预览通过。当前 HEAD 对应的正式 workflow 结果、最新 source SHA 与预览部署细节以 PR #24 描述为准。没有迁移业务页面或账户 UI。**                                             |
| **四、业务功能迁移** | 按本计划清单和依赖顺序迁移所有只读、账户、投稿、编纂、审核、管理模块；API/MCP 不变。                                                                                                                                                                                             | 尚未开始；依赖公共模块和逐模块验收。                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| **五、UI 优化**      | 集中处理已记录 UI 瑕疵；统一 token/组件状态；改善移动端、交互一致性和必要动画；按需评估高级组件。                                                                                                                                                                                | 尚未开始；与迁移功能验收分别记录。                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| **六、预览环境验收** | 独立预览域验证功能、权限、数据一致性、旧链接、响应式、浏览器、可访问性和构建产物安全；无高严重级遗留项，审阅回滚方案和发布审批证据。                                                                                                                                             | 尚未开始；只有达到门槛后才可申请生产切换。                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| **七、生产切换**     | 获得明确批准后将 Cloudflare Pages 生产前端切至 React；保留旧 release 及可执行回滚。新版本稳定并经批准后，另行清理旧版代码。                                                                                                                                                      | 尚未开始；生产切换、清理旧前端均须独立批准。                                                                                                                                                                                                                                                                                                                                                                                                                                     |

### 第三阶段公共模块交付状态

以下按实际依赖记录 PR 与模块对应关系；PR 数量不作为人为批次目标，也不改变七阶段授权边界。

| 交付            | 范围                                                                    | 状态                                                                                                                                               |
| --------------- | ----------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| PR #22          | React 应用壳、导航、URL 与浏览器历史兼容                                | Open；非生产预览已部署。此前正式 Actions 曾在 job 分配前无 runner 结束                                                                             |
| PR #23/#24      | 同属第二批：公共 API 客户端、响应校验、Query、会话与缓存隔离            | 两 PR 均 open 并按顺序堆叠；会话模块保持独立，未迁入账户页面                                                                                       |
| PR #24 当前工作 | 主题、基础组件组合、Dialog、Toast、加载/空/错误状态及 Provider 最小集成 | 已实现；本地 TypeScript、目标合成测试、扫描/hash/预算门禁和 preview hash 核对通过。当前正式 Actions 的 runner 状态与最终验收证据以 PR #24 描述为准 |

### 第三阶段第一批实施记录

- 将 `AppShell` 接到根路由，保留班史品牌、首页、全部现有栏目入口、投稿/账户/指南/免责声明和页脚信息链接；六个学期通过一个原生可访问选择框写入 Router URL。沿用现有主题颜色，并加入跳转主内容链接、可见键盘焦点、窄屏横向导航和减少动态效果规则。
- 根目录 `/index.html` 与历史仓库路径 `/history/index.html` 均以 replace 方式归一到 `/` 并保留查询参数。其余既有 `.html` 入口同时支持根目录和 `/history/` 前缀；保留旧 `view`、学期、`reading*`、`redirect`、`source`、`tab` 等 URL 状态。栏目切换对 `grade`、排序和阅读状态的清理遵循旧 `history/js/core/controls.js` 语义。
- 保留旧版 `editorial.html` 的入口门控：只有 `embedded=1` 或 `own=1` 可进入。TanStack Router 将数字型 query 解析为数值，因此守卫同时接受字符串和数值 `1`。业务页面未迁移的入口只显示清楚标注的迁移状态，不渲染模拟表单或档案数据。
- 历史入口及 not-found 页面按需加载。React 首页不请求 API、D1 或 MCP，不将生产数据作为预览内容。
- `frontend/tests/legacy-shell.spec.ts` 有 8 项定向 Playwright 用例，覆盖两个首页别名及 query 保留、登录页刷新、editorial 两种许可和拒绝路径、栏目切换/浏览器前进后退、全部学期选择、键盘焦点，以及 Chromium 320/390/768px 无横向页面溢出检查。当前构建的 8 项用例全部通过；这是 Linux Chromium 154 自动化测试，不是最低版本浏览器或真实设备实测。
- React 壳在相同 Cloud VM/Chromium 上五轮冷暖测量：桌面 FCP/LCP p75 604 ms、模拟移动端 3,416 ms；栏目导航点击到下一帧 p75 分别为 24.6 ms 和 82.4 ms。初始资源为 340,509 raw / 107,902 gzip / 93,477 Brotli bytes，首屏 JS 为 328,143 raw bytes；最大动态路径 2,172 raw bytes。`frontend/performance-budget.json` 冻结实际产物值并留 5% 体积余量（压缩入口 HTML 留 10%），壳运行时 p75 上限留 10% 余量。移动结果仍为模拟数据，不能关闭第二阶段实机门槛。
- 本批次验证：`npm run build` 及 `CHROMIUM_PATH=/usr/bin/chromium npx playwright test tests/legacy-shell.spec.ts` 的 8 项用例通过。Cloudflare Pages preview 为 `https://feat-react-shell-compat-qv90.15class-history.pages.dev`，来源提交 `10f2bf3a3313505b9211c9bd6c12365fa9ef0029` 的 release approval 与 HEAD 一致；Wrangler 4.173.1 从扫描通过的静态目录上传，目录不含 `functions/`。首页 HTTP 200，远端构建清单、Vite manifest、JS/CSS/动态分包与本地 hash 一致；剥离 Cloudflare Analytics 注入后 HTML hash 一致。复用同一应用代码 HEAD 已通过的 Chromium 154 页面 smoke（旧 URL、历史/刷新、入口门控、320/390/768px 布局；0 页面异常、0 API 请求）。Playwright WebKit、模拟屏幕和该预览不算最低版本 Safari 或真实设备验收。未改 Workers、MCP、API 契约或生产 Pages 配置，未生产部署或合并 PR。

### 第三阶段第二批实施记录

- `frontend/src/api/client.ts` 建立同源 `/api/*` 请求层，按注入 token provider 设置 Authorization，不读取 localStorage；固定 `credentials: same-origin`、`mode: same-origin`、`cache: no-store`，保留 `AbortSignal`，统一网络/HTTP/协议/响应校验错误，并用 Zod 校验响应结构。409 的 `currentRevision` 与现有 Workers 错误契约保持一致。
- 将原本内联 QueryClient 配置移动到 `src/api/query-client.ts`，以应用生命周期单例和 `AppProviders` 提供，保留原 retry/stale/focus 配置。token 持久化、登录/退出、账户切换、权限变化引发的 session 代际、在途请求取消、迟到结果隔离和缓存清理留到第三批；本批次不作授权决策。
- 6 项 API 客户端测试覆盖同源限制、身份注入/覆盖、AbortSignal、no-store、409 revision、Zod 错误脱敏及 AbortError 保留；React `npm run test:unit` 共 16 项通过，`npm run build` 的 strict 类型检查、产物扫描/完整性和性能预算均通过。没有调用真实 API、生产 D1/MCP 或生产数据，不修改 Workers、API 契约或业务 UI。
- 当前批次基于 PR #22 最新 shell HEAD，以 PR #23 独立 stacked PR 供审查；其预览只验证 React 产物与路由壳，API 工作流仍需合成响应覆盖，实际业务页面尚未接入。

### 第三阶段第三批实施记录

- `frontend/src/session/session-manager.ts` 实现既有 `site_token` / `admin_token` 入口作用域、`/api/auth/me` 身份恢复、会话 epoch、AbortSignal 级联取消、身份/角色/权限变化时清空 Query 与 Mutation cache，并在请求回包后检查快照以拒绝迟到结果。
- 凭据变化会在 API 请求发起前与锁定 token 比较；旧身份请求不能改用新账户凭据写入旧缓存。401 只清理发起请求所属的旧凭据且不删掉新账户 token；403 触发身份重验；退出会调用现有 `/api/auth/revoke-session`，失败时仍清理本地私有 UI 和缓存。
- 10 项会话定向单测覆盖身份与权限变化、在途取消、迟到响应、账户切换、401/403、恢复/退出、同一凭据 refresh 与 sign-out 并发，以及新凭据保护。React `npm run test:unit` 共 26 项通过；最新 HEAD `c802231` 的 `npm run build` 通过 strict 类型检查、产物扫描/哈希、完整性与性能预算，首屏 JS 实测 328,248 raw bytes。
- PR #24 的独立审查发现“凭据在途变化后迟到响应仍可返回”和“同一凭据 refresh 与退出并发可能保留本地登录”两项 P2；现已在 API 响应前复核当前凭据、退出时按真实 token 替换情况清理，并分别增加回归测试。两个 review thread 已解决。
- Pages 非生产预览 [feat-react-session-cache](https://feat-react-session-cache.15class-history.pages.dev/)（本次 deployment `f3edaf0e`）由 Wrangler 4.173.1 部署到 Pages project `15class-history` 的 branch `feat/react-session-cache`，使用扫描后的 `frontend/dist`，目录无 `functions/`。当前 HEAD `c802231` release approval 的 source-commit 与 HEAD 一致；本地构建使用 Node 24.19.0/npm 11.9.0/Vite 8.4.2。HEAD `c802231` 正式 React foundation run #49120638182 已在 Node 24.15.0 下执行 `npm ci`、生产 build、产物 scanner/hash 和性能预算并全部通过。远端根路由 HTTP 200，Vite manifest 和全部 JS/CSS chunk SHA-256 与本地一致；剥离 Pages Analytics 注入后入口 HTML hash 一致。部署分支不是生产 `main`，生产批准仍为 `not-granted`，生产配置未改。
- 为保持空壳首屏预算，当前没有从根入口静态导入会带入 Zod runtime 的 session manager；模块将在登录/账户路由迁移时按需连接。当前不表示用户可见登录、账户切换或权限 UI 已迁移。
- PR #24 基于 PR #23，#22 → #23 → #24 保持堆叠 open。PR #24 不迁移业务页面、不改变 API/Worker/D1/MCP 契约或生产配置。

各阶段按授权范围实施。维护人可明确授权在前一阶段验收未结束时开展独立的后续阶段批次；这不改变未完成阶段的验收状态。不得把文档、原型或测试 mock 描述为已迁移功能，也不得借此扩大到未授权的后续范围。

## 9. 技术债务、已知问题与迁移风险

| 事项                                | 当前证据与风险                                                                                                                                                                                                                                                                                                                                                                                                                     | 建议时点                                                                                                                                                                                                                                                                                                                                                           |
| ----------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| JWT/CORS 配置处置                   | `worker/wrangler.toml:11-13` 跟踪了 `JWT_SECRET` 和 `CORS_ORIGIN`（值不复制到文档）；Cloudflare 只读元数据显示 Worker 及 Pages preview/production 的 JWT/CORS 变量类型为 `plain_text`，CORS 值为通配符。是否曾用于真实签名、暴露范围、轮换窗口和允许 origin 尚待负责人确认。                                                                                                                                                       | **独立 P1 安全事项**；受限 API 接入或生产发布前确认并形成处置决定；若整改需另行授权。详见[安全整改登记](react-migration-security-remediation.md)。                                                                                                                                                                                                                 |
| 素材状态权限语义                    | `worker/src/routes/materials.js:71-109` 的 owner update 接受 `body.status` 并更新素材状态；`115-120` 的 MaterialCollector 检查在 decision 路由。是否允许投稿人将素材改为 `organized/in_use/archived` 尚待业务负责人确认。                                                                                                                                                                                                          | **独立 P1 权限/数据完整性事项**；投稿和素材工作流迁移前确认；必要的后端修复须另行授权。详见[安全整改登记](react-migration-security-remediation.md)。                                                                                                                                                                                                               |
| 前端全局状态和重复请求层            | `auth.js` 使用 `localStorage` token/全局变量；首页、阅读栏目、编辑器和旧管理面板各自发请求并处理错误。React Query 的缓存/身份隔离策略是新增安全风险点。                                                                                                                                                                                                                                                                            | 第二阶段建立共用层，第三阶段先迁移；需专项账户切换测试。                                                                                                                                                                                                                                                                                                           |
| 旧首页兼容与动态 UI                 | 多页面入口、URL 状态、modal/DOM 代码和搜索状态不是同一 Router。漏掉 `reading*` 深链或 popstate 会破坏已分享链接/回退语义。                                                                                                                                                                                                                                                                                                         | 第一阶段补全历史链接样本；第二及第四阶段逐类覆盖。                                                                                                                                                                                                                                                                                                                 |
| Pages 可能绕过 release 清理与扫描   | Pages 项目元数据显示 output directory 为 `history`、build command 为空；最新成功 production deployment 为 `main@a43eafc`。仓库 release build 输出为 `dist/release` 并清空 `data.js`。当前没有证据证明线上实际发布的 `history` 经过 release scanner 或审批，因此不能证明公开产物不含旧静态 archive。本 PR 的 React preview 使用已扫描的 React 静态文件直接部署到非生产分支，不验证或改变生产发布路径。                              | **独立 P1 发布安全事项**；Pages owner 需确认真实生产来源、scanner、归档清理、审批与回滚证据后，才能申请生产切换。不得在本 PR 更改生产配置。详见[安全整改登记](react-migration-security-remediation.md)。                                                                                                                                                           |
| Vite 产物安全扫描                   | React 专用递归 scanner 已扫描当前构建中的所有公开文件、入口/动态 chunk 和 source-map 内容；默认拒绝 source map、已知敏感特征和符号链接，并核验 SHA-256 manifest/批准状态。未知/未标注的私有内容无法由模式扫描器穷尽识别，仍需 API-only 数据流与清理构建约束。                                                                                                                                                                      | 本阶段已接入 React CI；随新增资源格式和安全 canary 更新规则。生产 Pages 门禁仍待 owner 确认。                                                                                                                                                                                                                                                                      |
| Worker/Pages Functions API 双份实现 | 两个业务源目前逐文件一致，变更仍可能漂移；现行 API 集成测试覆盖两端。迁移期间仍要做契约回归，不能只连到其中一套 API。                                                                                                                                                                                                                                                                                                              | 第四阶段及 Stage 6 对两种后端运行相关契约矩阵。                                                                                                                                                                                                                                                                                                                    |
| 文档索引落后实际代码                | `docs/project-knowledge/index.md`/架构/技术栈/功能等部分元数据仍指向 2026-05 或旧 commit，描述旧的静态 fallback、页面和工具；`CLAUDE.md` 也含不完整/过时的 API 和部署指引。此计划以当前代码为证，后续维护需再更新权威知识文档。                                                                                                                                                                                                    | 本次仅添加本规划索引；全面修订其它知识文档另行纳入维护任务。                                                                                                                                                                                                                                                                                                       |
| CI 运行时及浏览器覆盖不一致         | 旧版跨浏览器 workflow 原来使用 Node 22；目前根 CI、旧编辑浏览器 workflow 和 React 专项 workflow 均固定 Node 24.15.0。Playwright Chromium/Firefox/WebKit 自动化只代表对应测试构建，不代表 Chrome/Firefox/Safari 的最低发行版验证。                                                                                                                                                                                                  | Node 基线本阶段已统一；真实最低版本浏览器单独留在 Stage 6。                                                                                                                                                                                                                                                                                                        |
| 页面 UI/无障碍未完全验证            | QA 文档多数问题记录为已修复，但登录后台所有工作流、真实屏幕阅读器、iOS 手势/保存及部分异常 URL 组合仍标为未验证；`design-qa.md` 为历史导航/图谱对照，不能替代新版 UI 验收。                                                                                                                                                                                                                                                        | 按模块在 Stage 4/5/6 复查；旧问题先入清单，不以迁移顺手重设计。                                                                                                                                                                                                                                                                                                    |
| WebKit 768px 旧版筛选面板失败       | PR #23 根 CI run #49119733570 的 WebKit `light/768` 实际失败：`innerWidth=768`、`clientWidth=763`、media query false；触发器可见，但原生 `<details>` 点击后 panel 仍 `display:none`、`open=false`，两帧检查仍未观察到打开状态。紧随其后的 `dark/768` 同一流程通过。现已在 `tests/ui-matrix.cjs` 的紧凑布局真实 summary 点击后等待 `details.open===true`，保留两帧和原有 panel 可见断言；没有改写 DOM、增加请求超时或弱化 UI 断言。 | 维护人已授权旧版筛选 CSS 最小修复。当前证据能确认 WebKit 自动化该格失败，但不能确认是真实浏览器交互故障或测试同步缺陷；新增等待的最新 patch 尚无正式 WebKit 结果。PR #19/#22/#23/#24 更新后的 Actions jobs 均在未分配 runner、无步骤日志时失败；需维护人检查该仓库 Actions runner/用量/策略。Playwright WebKit 不等同 Safari；最低 Safari/iOS 和真实设备仍需另验。 |
| 生产环境仍有未证实的发布细节        | Cloudflare 只读配置和最新 Pages production deployment 已核实；实际发布物是否经过 `dist/release` 清理、是否有在线 scanner/审批门禁、历史链接来源及回滚职责未核实。D1 名称和 Worker 部署可见，MCP adapter/线上版本无法由本仓库确认。                                                                                                                                                                                                 | Stage 6 前由 Pages/Worker/MCP 负责人核实；不能用 CI/本地构建替代。                                                                                                                                                                                                                                                                                                 |

## 10. 测试、验收与发布标准

PR #19 的第二阶段仍待验收；最低版本浏览器、真实中端设备以及安全/发布/MCP 责任人确认仍未完成，不能把该 PR 标记为通过。第三阶段第一、二、三批 PR #22/#23/#24 均按顺序建立独立 stacked PR；PR #24 前一 HEAD 的 26 项 React 单测、build 和远端预览核验通过，新增 WebKit helper 修复已传播。最新正式 Actions job 未获 runner、无步骤日志，故没有最新 HEAD 的根 CI 验收结果。三批均未迁移具体业务页面。

### 第二阶段退出条件（均需留证）

| 条件                           | 可自主完成的工作                                                                                         | 需要的外部输入                                                                                                            | 当前状态与下一步                                                                                                                                  |
| ------------------------------ | -------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| 最低浏览器范围获班级维护人确认 | 保留已查明的兼容下限候选和版本矩阵；不能替班级作支持承诺                                                 | 班级维护人批准 Chrome/Edge、Firefox、Safari/iOS Safari 的发行版下限并指定责任人                                           | 待维护人决策；当前候选为 Chrome/Edge 111、Firefox 128、Safari/iOS Safari 16.4                                                                     |
| 最低版本浏览器专项实测         | 自动化脚本/记录模板及 WebKit 26.5 目标格已准备并通过；Firefox 128.0.3 已在 React PR 预览完成根路由 smoke | 提供维护人批准范围内的最低发行版浏览器和对应 OS；Safari/iOS Safari 需 Apple 平台设备/浏览器。Playwright WebKit 不能替代   | 部分完成；Firefox 128.0.3 只验证 React 空壳路由，headless viewport 为 450px。Chrome/Edge 111 和 Safari/iOS Safari 16.4 实测仍缺，支持范围仍待批准 |
| 真实中端移动设备性能测量       | 测量 harness、预算核对和结果分析可由本分支执行                                                           | 提供可实际操作的中端 Android/iOS 设备及其 OS/浏览器；必要时提供固定网络条件。云端视口模拟不计实机                         | 未完成；390×844 Chromium emulation 不能通过此项                                                                                                   |
| 安全/发布责任人确认            | 只读代码/Cloudflare 证据与 P1 整改登记已整理；可在收到授权后准备独立技术变更                             | Worker/Cloudflare 安全、素材权限、Pages 发布三类负责人给出决策；实际 secret/CORS/API/Pages 配置整改还需相应权限和单独授权 | 待确认；未改生产配置或 Workers/API；证据和优先级见[安全整改登记](react-migration-security-remediation.md)                                         |
| MCP 服务维护人确认             | 整理仓库中现有 MCP 调用边界，准备兼容核对清单                                                            | MCP 维护人提供部署版本、现有 API 契约/权限边界，并确认无需直连 D1                                                         | 待确认；线上 adapter 不在本仓库可验证范围内                                                                                                       |

任一条件未完成时，第二阶段保持“实施中/待验收”。不以模拟测试代替真实最低发行版或实机数据，不以 PR CI 结果代替 Cloudflare 线上发布门禁。

| 检查层                   | 计划覆盖                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| ------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 类型/静态检查            | TS strict；ESLint；API schema 边界、路由输入与设计系统 lint；确保旧端现有检查继续适用直到退役                                                                                                                                                                                                                                                                                                                                                                                                                  |
| 单元/组件                | URL 参数序列化/恢复、日期与状态映射、Zod 合同、权限展示纯函数、token/cache 生命周期、安全 HTML/史文解析；shadcn 基础交互、焦点和错误状态                                                                                                                                                                                                                                                                                                                                                                       |
| API/集成                 | 复用现有 Worker/Pages Functions 合成 D1 适配器和 API 集成测试；覆盖成功/错误类型、角色/所有权/访问等级、revision/幂等、版本/关系/栏目过滤；确认未改 API 契约                                                                                                                                                                                                                                                                                                                                                   |
| 端到端 Playwright 自动化 | 使用锁定的 Playwright 及其 Chromium、Firefox、WebKit 测试构建覆盖首页浏览与筛选、搜索/排序/URL/back-forward、史事及版本阅读、列传/栏目深链、登录/退出/账户切换、迟到响应、投稿/审核/管理工作流；可用合成服务端数据，不依赖生产名册/史事。Playwright WebKit 只算 WebKit 自动化覆盖，不算 Safari 验收                                                                                                                                                                                                            |
| 最低版本真实浏览器专项   | 在实际 Chrome/Edge 111、Firefox 128、Safari 16.4/iOS Safari 目标版本记录设备/OS/浏览器完整版本和验证结果；覆盖核心历史链接、认证、阅读、浏览器历史、触摸和布局。无法取得最低版本真实浏览器时保留为未通过的发布门槛，不能由 Playwright WebKit 替代                                                                                                                                                                                                                                                              |
| 响应式与无障碍           | 自动化与人工检查宽度至少 320/390/640/768/1024/1440/1920px；键盘、焦点、减少动态效果、主要无障碍语义；移动端另按真实设备覆盖触摸目标与核心操作                                                                                                                                                                                                                                                                                                                                                                  |
| 性能基线及预算           | 使用相同 Chromium、相同本地 HTTP server 与合成 API 对 legacy sanitized release 和 React app shell 进行五轮冷/暖测量，记录首屏资源、FCP/LCP/CLS、长任务、Event Timing INP 和 React 栏目导航点击到下一帧；压缩体积由相同 gzip/Brotli 算法复算。报告见 `docs/qa/react-foundation-performance-baseline.json`，预算见 `frontend/performance-budget.json`，构建检查体积和运行时预算一致性。React 壳已有可见内容，FCP/LCP/栏目导航反馈按本次样本建立基线；业务阅读、搜索/筛选及动态业务路由仍须匹配 legacy 页面另测。 |
| 移动端交互性能           | 本环境只提供 Chromium 桌面 VM，已对 390x844 viewport 使用 CPU 4x slowdown、150ms RTT、1.6Mbps 下行和 0.75Mbps 上行模拟，记录 legacy 搜索/筛选、React 栏目导航和长任务。这不是中端实机，也不是 Safari/iOS。真实中端设备及最低发行版浏览器样本尚缺，第二阶段性能门槛未满足；后续应在固定真实设备补测并与模拟结果区分。                                                                                                                                                                                           |
| 产物安全                 | 对 release 最终目录全部文件及所有 bundle/chunk/map 扫描；release 不含静态生产史事、名册、凭据/密钥；manifest 与哈希可复核；Canary 必须触发 fail closed                                                                                                                                                                                                                                                                                                                                                         |
| 发布/回滚                | 独立预览环境与生产配置隔离；验证旧 `.html` URL、Pages fallback、API/MCP 稳定；留存前一版 release/部署 id，演练切回旧 Pages 版本并确认 D1/API 无需回滚                                                                                                                                                                                                                                                                                                                                                          |

每个业务模块需通过正向流程、拒绝授权、空/加载/异常状态和关键 URL 检查；拒绝路径以 API 响应为准。浏览器检查不能替代后端权限验证，生产产物扫描也不能证明生产 D1/Cloudflare 绑定正确。

## 11. 发布切换、回滚与旧架构退役

1. 迁移开发和预览持续保持 `history/` 及现有 `build:pages:release` 可用；React 预览产物另行输出到受控目录，避免混入现行 release。
2. 第六阶段由维护人在独立 Pages 预览环境验证 React 构建命令、输出路径、API 绑定、缓存策略、CORS、SPA fallback 和全部安全门禁。不能从前端测试默认连生产数据。
3. 只有业务、权限、历史链接、浏览器及产物安全验收全部通过，且生产配置/审批证据经维护人复核，才申请第七阶段。生产 Pages 切换需明确批准；本规划本身不是生产切换许可。
4. 切换前记录当前 Pages release/deployment 和文件清单摘要，保留旧版构建及可执行的 Pages 回滚办法。切换后发现权限/数据泄露、历史深链失效或重大业务回归时优先回滚到旧 release，不通过关闭 API 安全门槛、恢复敏感静态数据或修改 D1 掩盖问题。
5. 回滚后重新核对线上入口/缓存和 API 版本，记录故障及修复；React 版本须在预览中复验后再次申请切换。
6. 旧版前端代码只在新版本稳定、回滚不再依赖该代码且取得单独明确批准后清理；不删除 D1 数据、Worker/Pages API 或 MCP 适配器作为旧 UI 退役的一部分。

## 12. 正式迁移启动前待解决事项

- 阶段退出前由班级维护人批准最低浏览器范围，并提交实际最低版本专项验证结果；Playwright WebKit 不作为 Safari 验收。
- 阶段退出前记录真实中端移动设备性能基线和固定条件。模拟移动测试只能用于迭代对比，不能代替该验收。
- Worker/Pages 安全负责人需在阶段退出前认领 JWT/CORS 事项并确认是否需要轮换/allowlist；维护人确认投稿人可编辑的素材状态范围。生产发布负责人需确认 Pages 实际构建来源、release 清理/扫描、审批与回滚证据。对应 P1 项见[安全整改登记](react-migration-security-remediation.md)，实际生产/API 整改仍须另行授权。
- Pages 只读配置已知生产分支 `main`、输出目录 `history`、空 build command，最新 production 部署 `main@a43eafc` 成功；没有证据证明实际产物经过 `dist/release` 安全机制。须由 Pages owner 核实并记录，不得误将 React PR CI 视为生产发布验收。
- 阶段退出前与现有 MCP 服务维护人确认线上版本/调用 API 契约和前端兼容要求。MCP 不属于本仓库，前端迁移期间不得要求 MCP 直连 D1 或切换接口。
- React foundation/app shell 的首屏与两个小型 legacy/not-found dynamic chunks 已按实际 build 和五轮 runtime 样本冻结预算；Node/npm/CI 与旧 build 独立。业务 route/dynamic chunk 尚不存在，相关门槛在实施具体业务路由时补齐。
- 五轮 Chromium 的本地与移动 emulation 基线已保存，但未能验证最低发行版浏览器或真实中端移动设备；按原验收要求，阶段性能门槛仍未全部关闭。

安全密钥、CORS、素材状态和 Pages 发布整改仍属独立事项，未在本批次实施。最低发行版浏览器实际环境、真实移动设备及安全/发布/MCP 维护人输入目前不可得，已列为第二阶段未完成的退出条件；PR #24 当前 Actions 未获得 runner 的运行与最终预览证据见 PR 描述，未手动重跑失败 job。当前进度：**第一阶段已完成；第二阶段 PR #19 实施中/待验收；第三阶段 PR #22/#23/#24 按依赖顺序实施，PR #23 与 #24 同属第二批；第四阶段及业务页面迁移未开始。**
