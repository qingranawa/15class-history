---
last_updated: 2026-12-12
status: stage-2-foundation-in-progress
covers_branch: feat/react-foundation
---

# React 基础架构建设记录

本文记录第二阶段在独立分支中的实际实现。权威迁移范围、业务清单、安全要求和七阶段路线见 [React 迁移规划](react-migration-plan.md)。截至本记录，第一阶段已合并；第二阶段基础工程已建立并完成本地专项检查，但阶段退出门槛尚未全部关闭。第三阶段和业务迁移均未开始。

## 已落地的工程结构

- `frontend/` 是独立 npm 项目，不加入 npm workspace；仅由 `frontend/package.json` 与 `frontend/package-lock.json` 管理 React 依赖。根目录项目仍管理旧前端构建和检查。
- React shell 包含 React 入口、手动定义的 TanStack Router、TanStack Query Provider、Tailwind 样式与主题令牌、shadcn/ui 风格 Button 基础组件和 `cn` 工具。入口 route 为空，不显示占位业务内容或合成业务数据。
- `src/features/README.md` 记录业务领域的建议归属。尚未迁移页面，因此不会为未来的 API、schema、hooks 或权限逻辑建立空壳抽象。
- Vite 输出只写入 `frontend/dist`；旧版构建继续使用根目录 `dist/development` 和 `dist/release`。React source map 关闭，目标语法为 ES2022。
- 开发服务、生产构建和本地预览分别由 Vite dev、Vite build 和 Vite preview 提供。React 预览与 Cloudflare Pages 生产发布没有连接。

## 锁定依赖和运行时

所有直接依赖版本均精确固定在 `frontend/package.json`，lockfile 锁定完整解析树。关键版本如下：

| 项目 | 锁定版本 |
| --- | --- |
| React / React DOM | 19.3.1 |
| TypeScript | 7.0.2，开启 `strict` |
| Vite / React plugin | 8.4.2 / 6.3.1 |
| TanStack Router | 1.171.0 |
| TanStack Query | 5.108.7 |
| Tailwind CSS / Vite plugin | 4.3.5 / 4.3.5 |
| shadcn/ui 基础 | 源码组件模式；Radix Slot 1.5.3、CVA 0.7.1、clsx 2.1.1、tailwind-merge 3.7.3 |
| Motion | 15.0.2 |
| Zod | 4.6.7 |
| Lucide React | 1.90.0 |
| Playwright | 1.66.0 |

Prestige UI、Magic UI、React Hook Form 没有安装；当前没有实际需求调用它们。根 CI、旧版浏览器工作流和 React workflow 使用同一个 Node.js 24.15.0 运行时基线；前后端两个 npm 项目分别执行 `npm ci`，没有 workspace hoisting。

## 常用开发与检查命令

从仓库根目录执行：

```sh
cd frontend
npm ci
npm run dev
npm run typecheck
npm run build
npm run preview
npm run test:unit
npm run test:e2e
npm run check
```

Playwright 默认对构建后的 preview 运行；设置 `REACT_TEST_DEV_SERVER=1` 时改用 Vite dev server。React CI 仅在 `frontend/` 安装与检查，不取代根目录旧版检查。PR 若涉及两边，分别安装对应 lockfile。

## PR #19 复审补充验证

初审 Editorial browser engines run #38 的 Chromium/Firefox/WebKit 编纂流程均通过；UI matrix 仅在 Chromium light/dark 的 768px/1440px 尝试点击桌面布局隐藏的窄屏折叠按钮。修正按视口选择控件后，run #39 的 Chromium、Firefox 全部 matrix 通过；WebKit 仅在 768px light/dark 触发了“`#viewFilterToggle` 必须隐藏”的断言。此断言依赖浏览器对 `<summary>` 的呈现细节，故调整为断言桌面 disclosure 已打开、筛选面板可见，窄屏才点击折叠按钮。

最新 Editorial browser engines run #40 的 Chromium、Firefox 全部 matrix 及 WebKit 编纂流程和其余断点均通过；但 WebKit 26.5 在 768px light/dark 的筛选面板可见性断言实际失败。日志显示 `#viewFilter.open === true`，而 `.view-filter-panel.isVisible()` 为 false。当前旧版实现的控制代码在 `history/js/core/controls.js:476-479` 于该断点打开 `<details>`，CSS 在 `history/css/museum-details.css:443-471` 隐藏 `<summary>` 并将面板改为静态布局，因此这次失败不是已移除的 summary 断言，而是 WebKit 测试中观察到的旧版 UI 兼容问题。保留该失败和证据，不用放宽断言掩盖；本阶段不改旧版业务 UI，需在维护人确认浏览器支持范围后安排针对性兼容处理。它只说明 Playwright WebKit 26.5 的结果，不等同 Apple Safari 的结果。

本次 React 单元/组件/产物 scanner/资源图测试 3 组通过；`npm run build` 的 TypeScript、Vite、release scanner、SHA-256 清单和性能预算检查通过，预算检查还会核对 Markdown 表格、机器测量 JSON 与预算 JSON。根 CI #16 与 React foundation #3 通过。Editorial #40 的唯一失败范围为 WebKit 26.5、768px、light/dark 两个 cell；本机没有安装 WebKit Playwright browser binary，故以 CI 日志和对应源码完成定向调查。未运行无关业务全量测试。

## 构建产物检查和发布边界

构建先清理并确认输出路径位于 `frontend/`，再执行 TypeScript 检查和 Vite build。递归 scanner 检查输出目录内所有文件（含入口、动态 chunk、CSS、HTML、静态资源和 `.vite/manifest.json`），只对该精确 Vite manifest 路径例外允许 `.json` 扩展名，仍扫描其内容。scanner 拒绝非普通文件及符号链接、其它禁止的数据/归档文件类型和文件名、公开 source map，以及已知私有 canary、JWT/凭据、名册和受限等级字段特征。随后为发布文件生成 SHA-256 `BUILD-MANIFEST.txt` 和扫描状态记录 `RELEASE-ARTIFACT-APPROVAL.txt`；该记录固定为 `production-approval=not-granted`。CI 再次校验扫描和 hash，并执行文件体积预算。

此 scanner 是已知模式扫描，不可能证明任意未知私有文本都不存在。它不能替代生产史事只由 API 获取、构建不携带生产数据、后端执行权限判断及现有 Pages 发布审批。Vite 产物检查没有改动或取代旧版 `scripts/public-artifact.mjs`。本仓库未配置 React Pages deploy job，也未触发部署。

## 浏览器和性能基线

Tailwind CSS 4 对应的当前目标下限为 Chrome/Edge 111、Firefox 128、Safari/iOS Safari 16.4；这是待维护人确认的支持承诺。Playwright Chromium/WebKit 自动化通过不等同于在这些最低发行版浏览器上实测，特别是 WebKit 不等同 Apple Safari。本地环境没有最低发行版真实浏览器和真实中端移动设备，相关验收仍待完成，也不能以 Chromium 移动模拟替代实机基线。

五轮 legacy release 与 React 空壳 Chromium 冷/暖缓存报告和方法见 [性能基线及预算](../qa/react-foundation-performance-baseline.md) 及机器可读报告 [react-foundation-performance-baseline.json](../qa/react-foundation-performance-baseline.json)。预算检查读取 Vite manifest 的传递静态依赖、CSS、素材和嵌套动态路由路径上的累计父子依赖闭包；也解析 HTML 本地 script/link/media/srcset/inline style 和 CSS `url()` 引用，计入首屏及动态路由增量资源。manifest 缺失、引用的文件缺失或未归类 JS 会失败。构建时还逐项比较测量 JSON、`performance-budget.json` 的 legacy p75 与 React 空壳 runtime 指标，防止数据漂移。React shell 最近一次五轮测量的长任务 p75 为桌面 63ms、移动模拟 121ms；Markdown、机器报告和预算 JSON 已统一。现有业务路由和可见页面尚不存在；不能把零 async chunk 或空壳无 FCP/LCP 当作未来业务页面达标，业务性能门槛需在实际路由迁移时重新匹配并审查。

## 核验事项和待办

Cloudflare 只读核验发现 Worker 及 Pages preview/production 的 JWT 和 CORS 变量类型为 `plain_text`，CORS 当前是通配符。Pages 项目配置的生产分支为 `main`、output directory 为 `history`、build command 为空；最新成功部署对应 `main@a43eafc`。实际上传内容是否经仓库的 archive 清理、扫描和审批无法由元数据证明。另发现素材本人更新路由可提交 `status` 字段，业务维护人须确认其权限语义。证据、优先级及责任人确认门槛集中记录在[独立安全整改登记](react-migration-security-remediation.md)。

上述情况仅记录为待负责人确认或单独授权的安全/发布事项。本阶段没有修改 JWT/CORS、素材 API、Workers、D1、MCP 或 Pages 配置，也没有把密钥写入文档或前端。

第二阶段退出条件包括：班级维护人批准最低浏览器范围；实际最低版本浏览器专项完成；真实中端移动设备性能基线记录并据此复核预算；JWT/CORS、素材状态权限、Pages 发布门禁及 MCP 接口分别有责任人确认、决定和后续处理记录。实机、最低版本及负责人确认均未完成时，第二阶段维持“实施中/待验收”，不得由模拟测试或 PR 合并替代。第三阶段尚未授权。
