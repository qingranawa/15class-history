---
last_updated: 2026-12-17
status: historical-stage-2-record-superseded-by-takeover-audit
covers_branch: feat/react-session-cache
---

# React 基础架构建设记录

> **2026-12-17 接管说明：** 本文件记录阶段二/三建设时的历史状态，其中“PR #19 Open、业务页面尚未迁移、登录/账户/业务页面未迁移”等句子已被 main 上的 #24/#26 合并实现取代。当前代码、七阶段真实进度、预览与阻塞以 [接管审计报告](../qa/react-migration-takeover-audit.md) 和 [阶段验收报告](../qa/react-migration-stage-acceptance-2026-12-17.md) 为准。

本文记录第二阶段在独立分支中的实际实现。权威迁移范围、业务清单、安全要求和七阶段路线见 [React 迁移规划](react-migration-plan.md)。第一阶段已合并；第二阶段基础工程、React Pages PR 预览及 CI 已建立，但阶段退出门槛尚未全部关闭。按维护人授权，第三阶段第一批 PR #22 与第二批 API、查询、会话及缓存 PR #23/#24 按依赖顺序提交审查；本分支在 PR #24 继续把 `SessionManager` 接入外壳，提供身份/服务端角色的只读展示和退出动作，不含登录、账户管理或业务页面。

## 已落地的工程结构

- `frontend/` 是独立 npm 项目，不加入 npm workspace；仅由 `frontend/package.json` 与 `frontend/package-lock.json` 管理 React 依赖。根目录项目仍管理旧前端构建和检查。
- React shell 包含 React 入口、手动定义的 TanStack Router、TanStack Query Provider、跟随系统偏好的主题 Provider、全局 Toast Provider、Tailwind 样式与主题令牌、shadcn/ui 风格 Button、原生模态 Dialog、加载/空/错误状态组件和 `cn` 工具。主页仍只显示迁移外壳与 URL 派生栏目；全局外壳通过 `/api/auth/me` 恢复身份，并只展示服务端角色和访问级别，不承担授权判断。
- `src/features/README.md` 记录业务领域的建议归属。尚未迁移页面，因此不会为未来的 API、schema、hooks 或权限逻辑建立空壳抽象。
- Vite 输出只写入 `frontend/dist`；旧版构建继续使用根目录 `dist/development` 和 `dist/release`。React source map 关闭，目标语法为 ES2022。
- 开发服务、生产构建和本地预览分别由 Vite dev、Vite build 和 Vite preview 提供。Cloudflare Pages PR 预览通过 Wrangler 直接部署到非生产 `feat/react-foundation` 预览分支；它与 `main` 生产发布分离，不改变 Pages 项目配置。

### 第三阶段公共基础组件实现

- `AppProviders` 现在在真实 React 入口中组合 `ThemeProvider`、现有 `QueryClientProvider` 和 `ToastProvider`。主题订阅 `prefers-color-scheme` 的变化并更新根元素 `data-theme`，用当前旧版的系统深浅色方向配置语义 token；没有新增持久化设置或主题切换控件。
- `ToastProvider` 提供带类型与自动消失/手动关闭的通知 API；通知出现时才挂载命名区域，并分别用 `status` / `alert` 语义播报。通知 CSS 动态按需加载，避免占用首屏样式预算。
- `Dialog` 使用浏览器原生 `<dialog>.showModal()`，支持 Escape、点击背景关闭、标题/说明关联和浏览器焦点恢复。`LoadingState`、`EmptyState`、`ErrorState` 提供共享状态外观与 `status`、`alert`、`aria-busy` 语义；错误重试由调用方传入，不在组件内发起请求。
- Playwright 合成 harness 位于 `frontend/tests/fixtures/`，只覆盖主题变化、模态交互、通知、重试和 390px 模拟视口，不属于正式应用路由，也不生成业务数据。`session-shell.spec.ts` 用拦截的 synthetic `/api/auth/me` 与撤销响应验证初始恢复、换号期间清除旧身份、角色展示、退出和 320/390/768/1440px 布局；不连接生产 API/数据库。登录、注册、账户管理页和业务页面仍未迁移。
- `SessionProvider` 通过 `useSyncExternalStore` 订阅现有 `SessionManager` 的 `anonymous/restoring/authenticated` 快照；账户变化时现有 manager 会推进 epoch、取消关联请求并清除 Query cache，迟到响应继续由 manager 拒绝。外壳的角色/等级文字只是 API 返回信息，不控制路由、数据查询或操作权限；退出时复用 manager 的撤销与本地清理逻辑。
- 2026-12-13 定向验证：TypeScript 与组件 SSR smoke 通过；使用系统 Chromium 154 运行主题、模态、通知和状态交互合成用例。`npm run build` 的 TypeScript、Vite 构建、全产物扫描、SHA-256 清单校验与冻结体积预算均通过。此构建首屏 JS 为 330,560/344,553 bytes，首屏 CSS 为 12,236/12,513 bytes，总输出为 348,471/361,428 bytes；预算保持冻结，Toast 的 1,278-byte CSS 按需下载。这里是构建体积核对，不是新的运行时性能基线。该系统浏览器和 390px 模拟视口不构成最低版本或真实设备验收。

## 锁定依赖和运行时

所有直接依赖版本均精确固定在 `frontend/package.json`，lockfile 锁定完整解析树。关键版本如下：

| 项目                       | 锁定版本                                                                    |
| -------------------------- | --------------------------------------------------------------------------- |
| React / React DOM          | 19.3.1                                                                      |
| TypeScript                 | 7.0.2，开启 `strict`                                                        |
| Vite / React plugin        | 8.4.2 / 6.3.1                                                               |
| TanStack Router            | 1.171.0                                                                     |
| TanStack Query             | 5.108.7                                                                     |
| Tailwind CSS / Vite plugin | 4.3.5 / 4.3.5                                                               |
| shadcn/ui 基础             | 源码组件模式；Radix Slot 1.5.3、CVA 0.7.1、clsx 2.1.1、tailwind-merge 3.7.3 |
| Motion                     | 15.0.2                                                                      |
| Zod                        | 4.6.7                                                                       |
| Lucide React               | 1.90.0                                                                      |
| Playwright                 | 1.66.0                                                                      |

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

初审 Editorial browser engines run #38 的 Chromium/Firefox/WebKit 编纂流程均通过；UI matrix 仅在 Chromium light/dark 的 768px/1440px 尝试点击桌面布局隐藏的窄屏折叠按钮。修正按视口选择控件后，run #39 的 Chromium、Firefox 全部 matrix 通过；WebKit 仅在 768px light/dark 触发了“`#viewFilterToggle` 必须隐藏”的旧断言。该断言依赖浏览器对 `<summary>` 的呈现细节，故调整为断言桌面 disclosure 已打开、筛选面板可见，窄屏才点击折叠按钮。

run #40 显示 WebKit 26.5 在 768px light/dark 下 `#viewFilter.open === true`，但面板仍不可见；Chromium/Firefox 全矩阵、WebKit 其他断点及编纂流程通过。当时的候选解释是原生 `<details>` 唯一 `<summary>` 被 `display:none` 后，WebKit 未显示非 summary 子内容；该日志没有记录祖先样式和几何，故只能作为触发因素假设，不能单独确定历史故障根因。候选最小修复是保留原生 summary 节点，改为视觉隐藏并保持 `<details open>`，不改面板结构。Playwright WebKit 不等同 Apple Safari。本 Cloud 环境下载了 WebKit 26.5 测试构建，但缺少 GTK/Graphene 等运行库，不能本地启动。

Editorial browser engines run #42 的失败 job 定向重跑后，三种引擎的编纂流程全通过，Chromium 与 Firefox UI matrix 全部通过；先前 Firefox 153、375px、dark 的导航超时未复现。WebKit 768px light/dark 读到 `#viewFilter.open === false`。UI matrix 只等待 `DOMContentLoaded`，而 `history/auth.js` 随后异步加载 API、配置和纪念横幅，再调用 `initHistory()`；因此先补上了等待 `window._historyInitialized` 的测试同步，保持原 10 秒默认等待和断言。定向 Chromium 768px light 通过。但 Editorial #43 在等待 readiness 后仍于 WebKit 768px light/dark 读到 `open === false`，说明初始化竞态并非完整解释。现已给该断言加入可观测状态（窗口/布局宽度、768px media query、open 属性、summary/panel 样式、应用 readiness），等待下一次针对性 CI 输出。没有据此修改旧版 UI。

Editorial #44 在等待 readiness 后，WebKit 768px light/dark 的 `details.open` 断言及 panel 容器 `isVisible()` 均通过；之后点击 `[data-type="biographies"]` 超时，Playwright 日志显示按钮节点已找到但不可见。该矩阵其它 WebKit 宽度通过；三引擎编纂流程、Chromium/Firefox 全矩阵通过。结合 #40，当时将 summary 隐藏与 `<details>` 子内容异常视为主要假设；失败日志没有按钮及祖先的 computed style/rects，因此不能据此断言 `<details>` 是唯一原因。

Editorial #46 显示 WebKit light 的请求宽度/`innerWidth` 是 768px，但 `clientWidth` 和 `visualViewport.width` 为 763px，`matchMedia('(min-width:768px)')` 为 false，因此该格实际使用窄屏布局；旧测试按请求宽度错误期待桌面 disclosure。WebKit dark 768px 仍遇到筛选按钮不可见。首版绝对定位的 clipped summary 未完全修复该交互。

维护人于 2026-12-12 单独授权修改旧版筛选面板 CSS。UI matrix 依据实际 `matchMedia('(min-width:768px)')` 选择桌面/紧凑布局，没有修改 DOM、Worker/API 或其它业务 UI。独立诊断分支在同一业务代码 HEAD `e55cbd9` 上只运行 WebKit 目标格： [run #48980692073](https://github.com/qingranawa/15class-history/actions/runs/48980692073) 请求 768px/light，[run #48980865873](https://github.com/qingranawa/15class-history/actions/runs/48980865873) 请求 768px/dark。两格实际 `innerWidth=768`、`clientWidth=763`、`matchMedia=false`，因此正确走紧凑 disclosure；打开后按钮、分组和面板 `display/visibility/content-visibility` 均可见且有非零 rect，`capture()` 前后状态一致，真实按钮点击通过。把同一面板临时移出 `<details>` 并锁定其 computed styles 后仍可见，说明当时状态下 `<details>` 不是隐藏祖先。另以 773px 请求使 WebKit 实际 `clientWidth=768`、`matchMedia=true`，在[run #48981705939](https://github.com/qingranawa/15class-history/actions/runs/48981705939) 验证当时桌面样式：面板和按钮在截图前后均可见，真实点击通过。2026-12-13 的截图回归发现零尺寸 summary 留在文档流产生约 27px 空行；当前桌面样式已改为 `position:absolute`，`:focus-visible` 恢复为 `position:static`。上一轮 WebKit 目标格尚未覆盖这一最新定位变化，随本次修复重新验证。历史 #46 dark 超时的确切触发因素因原日志缺少祖先诊断，无法追溯到唯一原因。上述为 WebKit 自动化验证，不等同 Safari 验收。

run #41 在 Chromium 编纂工作流等待 `PUT /record-versions/2` 超时，未运行 UI matrix。同一工作流在 #40 通过；只对该 Chromium 用例做了本地定向复现，原始代码也通过。调用链核对发现测试等待 API fixture 标记响应完成后，马上继续操作版本表单；应用处理器此时还会异步执行 `refreshVersionEditor()` 并替换表单，原测试没有等待重新渲染完成。现已修正测试同步：等待“默认版本”状态出现在新 DOM 后再提交排序，校验输入 `sortOrder=4`、PUT 响应 200 和 `If-Match: "1"`；不延长 5 秒等待。超时诊断现在会打印匹配/最近 synthetic 请求的 method、path、body、revision 和响应状态。修正后的单项 Chromium 编纂用例通过：390px/1440px 工作流和 320px 阅读版本检查均通过。

React foundation CI 原本只监听 `frontend/**` 和 workflow 自身，没有监听被预算校验读取的 `docs/qa/react-foundation-performance-baseline.json/.md`。现已把两份源报告加入 push/PR path filter；修改 `frontend/performance-budget.json` 仍由 `frontend/**` 覆盖。

PR HEAD `e55cbd9` 的根 CI #22 与 React foundation #9 通过。Editorial run #47 在 Chromium light 390px 的 `page.goto(..., waitUntil: 'domcontentloaded')` 10 秒超时后结束，常规流程没有执行到 WebKit；这次 PR 状态仍是失败。为定位该单格，独立 run [#48981359740](https://github.com/qingranawa/15class-history/actions/runs/48981359740) 使用相同 Chromium/390px/light、fixture 和 10 秒导航限制复查，`DOMContentLoaded` 与 `_historyInitialized` 均通过；没有 `requestfailed` 或页面异常，Google Fonts CSS 返回 200，但有部分 gstatic 字体请求仍在后台。单次成功不能证明这些请求造成先前超时，故没有延长 timeout、放宽断言或改动业务代码。

HEAD `44f0cfe` 的 Editorial browser engines run [#48981968258](https://github.com/qingranawa/15class-history/actions/runs/48981968258) 于 2026-12-12 13:50:52 UTC 启动，在取消前没有完成。日志显示 Chromium、Firefox、WebKit 的编纂流程均通过（各含 390px/1440px 工作流和 320px 阅读版本检查），Chromium 与 Firefox 的 light/dark UI matrix 全部通过；WebKit UI matrix 已通过首项 `unbound biography and safe content`。14:02:30.495Z，WebKit `verifyRecordFailure` 的 `page.goto(http://127.0.0.1:8765/?view=timeline)` 记录 connection refused；同秒的 14:02:30.529Z runner 记录 `The operation was canceled`，job 在 14:02:34Z 以 cancelled 结束。该任务由本轮操作者在运行中取消，workflow 使用后台本地 Python HTTP server，故时间关系更支持取消清理造成的连接中断；现有日志不能把它证明为独立产品缺陷。此 run 不计通过，也不再以“无步骤日志/runner 停滞”描述；未完成的 WebKit 剩余矩阵仍待适当时机复核。#41 的 `PUT /record-versions/2` 竞态修正包含在此前三个引擎均通过的编纂流程内，没有通过延长超时或放宽断言处理。

2026-12-13 PR #23 的根 CI run [#49116010644](https://github.com/qingranawa/15class-history/actions/runs/49116010644) 在 Editorial WebKit dark/768px 的 panel 可见断言失败。该格之前记录的快照显示 `innerWidth=768`、`clientWidth=763`、`matchMedia=false`，details 为 open，panel 为 `display:block/visibility:visible` 且具有非零 rect；失败发生在后续 `openFilter()` 调用，报错上下文仍引用 `toggle.isVisible()` 异步检查之前取得的 `details.open`。据此定位到测试辅助函数读取/使用状态快照的同步缺陷；日志不能证明为当前用户可见 CSS 问题。最小修复在 `tests/ui-matrix.cjs` 中于异步可见性检查后重新读取 live `details.open`，等待两帧，再用最终 `display`、`visibility`、rect 诊断保持原有 panel 必须可见断言。未增加 timeout、未放宽断言、未修改本轮业务 CSS。

第一次正式修复运行 #49118845245 只在 L0 `format:check` 失败，原因是主分支差异范围内这段此前新增的 helper 缩进未符合 Prettier；按实际检查范围修正后提交 `801edcab713b1e238e1c1311c9d58f7d56db6195`。其后 PR #23 的正式 Editorial WebKit run [#49119733570](https://github.com/qingranawa/15class-history/actions/runs/49119733570) 实际失败于 `light/768`：请求宽度 768px、`clientWidth=763`、`matchMedia('(min-width:768px)')=false`；helper 点击紧凑筛选 summary 后，经过两帧检查仍为 `details.open=false`、panel `display:none`。同一轮 `dark/768` 随后通过。失败是原生 disclosure 点击后的状态未被可靠同步；并非把 WebKit 结果等同 Safari，也没有日志证明当前线上用户遇到相同故障。

最小修复提交在 PR #19 commit `82b2dbf8216a22de6b442d52b24a6ca83033dff1`：保留真实 summary 点击，等待实际 `details.open` 状态，再执行两帧与原面板可见断言；未直接改写 DOM 状态，也未放宽断言。按 PR 顺序以签名合并提交传到 #22 (`80d4088`)、#23 (`82c4a7e`) 和 #24 (`58bb40d`)。格式检查和 `node --check` 通过。

上述新 HEAD 的正式 Actions 运行目前无法提供验收结果：#19 React foundation #49122558521/#19 根 CI #49122558561、#22 #49122582010/#49122581987、#23 #49122599105/#49122599150、#24 #49122631872/#49122631868 均以 job 无 runner、无步骤日志结束；#24 之前的 #49120638186 只重跑失败 job 后仍出现相同结果。工作流本身在 GitHub API 中为 `active`，但当前连接没有仓库 Actions 使用额度/Runner policy 管理权限，无法确认服务端拒绝派发的组织级原因。此前成功的 L0、L1 与旧 HEAD 结果不替代上述最新提交验证。

Codex 对 HEAD `b6eba19` 的复审发现两个 P2：React artifact scanner 在 branch-linked worktree 中手工解析 worktree admin directory，无法找到 common Git directory 的分支引用；现改用 `git rev-parse --verify HEAD`。把当前 scanner 放进临时分支 worktree 并 finalize 实际产物后，归档内 `source-commit` 与该 worktree 的 `HEAD` 完全相同；scanner 的 6 项现有单元测试通过。另一项是旧版桌面筛选 smoke 仍要求 summary `display:none`，与可聚焦的 clipped summary 样式不一致；断言已改为检查零尺寸、裁切与隐藏溢出，同时确认筛选面板可见且位于搜索框之后。只对 Chromium 跑旧版 browser smoke 的八个宽度（320–1920px），全部通过；没有重跑其余浏览器/业务矩阵。

2026-12-13 的 PR 根 CI #49045498095 首次触发 390px 筛选 smoke 失败：面板已展开后，测试辅助函数再次无条件点击折叠按钮，把面板关闭。`openFilter()` 现只在面板关闭时点击。修复后 Chromium 390px light/dark 的本地定向矩阵和正式 CI `#49047207211` Accessibility and theme smoke 均通过。

同一正式 CI 后续在旧首页视觉回归的 `home-768-light`、`home-768-dark`、`home-1440-dark` 失败，分别变化 2.82%、3.00%、2.04%，原阈值保持 2%。本地用相同固定合成数据和 Playwright 浏览器复现；差异从筛选区开始，桌面 visually-hidden `<summary>` 虽为零尺寸但仍留在文档流，产生约 27px 空行并下移其后内容。最小修复是在桌面样式中将 summary 设为 `position:absolute`；`:focus-visible` 仍恢复 `position:static` 和完整焦点样式。相同四个首页截图定向复测均为 0.00% 像素变化，没有更新截图基线或放宽阈值。新 PR CI 将验证正式完整矩阵。

## 构建产物检查和发布边界

构建先清理并确认输出路径位于 `frontend/`，再执行 TypeScript 检查和 Vite build。递归 scanner 检查输出目录内所有文件（含入口、动态 chunk、CSS、HTML、静态资源和 `.vite/manifest.json`），只对该精确 Vite manifest 路径例外允许 `.json` 扩展名，仍扫描其内容。scanner 拒绝非普通文件及符号链接、其它禁止的数据/归档文件类型和文件名、公开 source map，以及已知私有 canary、JWT/凭据、名册和受限等级字段特征。随后为发布文件生成 SHA-256 `BUILD-MANIFEST.txt` 和扫描状态记录 `RELEASE-ARTIFACT-APPROVAL.txt`；该记录固定为 `production-approval=not-granted`。CI 再次校验扫描和 hash，并执行文件体积预算。

此 scanner 是已知模式扫描，不可能证明任意未知私有文本都不存在。它不能替代生产史事只由 API 获取、构建不携带生产数据、后端执行权限判断及现有 Pages 发布审批。Vite 产物检查没有改动或取代旧版 `scripts/public-artifact.mjs`。Cloudflare Pages 项目只读配置仍为生产分支 `main`、空 build command、输出目录 `history`；该设置会让 Git 自动 PR 部署继续服务旧版目录。本阶段未修改该项目设置，通过 Wrangler 将经 React artifact scanner 和 hash manifest 检查后的三个浏览器文件直接上传到 `feat/react-foundation` 的 preview deployment。公开地址为 [React PR 预览](https://feat-react-foundation.15class-history.pages.dev/)，部署记录为 preview 环境；HTTP 返回 200。远端 JS/CSS SHA-256 与本地 Vite 构建完全一致。此预览上传未触及生产分支、生产配置或生产部署。

## 浏览器和性能基线

Tailwind CSS 4 对应的当前候选下限为 Chrome/Edge 111、Firefox 128、Safari/iOS Safari 16.4；这是待维护人批准的支持承诺。`frontend/vite.config.ts` 对 JS 与 CSS 输出显式设置该暂定目标，但构建目标不 polyfill 浏览器 API。Playwright Chromium/WebKit 自动化通过不等同于在这些最低发行版浏览器上实测，特别是 WebKit 不等同 Apple Safari。2026-12-13 使用真实 Firefox 128.0.3 浏览器打开 React PR 预览，根路由及 query string 正常、无横向溢出；该 headless Firefox 的实际 viewport 最小为 450px，故不计作 390px 手机宽度验收。已有 Mac Safari 27.2 记录继续复用，但不等同 Safari 16.4 最低版本。尚无 Chrome/Edge 111、Safari/iOS Safari 16.4 浏览器及真实中端 Android/iOS 设备，支持范围批准和实机验收仍待完成；不能以 Chromium 移动模拟替代实机基线。

五轮 legacy release 与 React 空壳 Chromium 冷/暖缓存报告和方法见 [性能基线及预算](../qa/react-foundation-performance-baseline.md) 及机器可读报告 [react-foundation-performance-baseline.json](../qa/react-foundation-performance-baseline.json)。预算检查读取 Vite manifest 的传递静态依赖、CSS、素材和嵌套动态路由路径上的累计父子依赖闭包；也解析 HTML 本地 script/link/media/srcset/inline style 和 CSS `url()` 引用，计入首屏及动态路由增量资源。manifest 缺失、引用的文件缺失或未归类 JS 会失败。构建时还逐项比较测量 JSON、`performance-budget.json` 的 legacy p75 与 React 空壳 runtime 指标，防止数据漂移。按暂定浏览器目标更新后的 React shell 五轮长任务 p75 为桌面 78ms、移动模拟 163ms；Markdown、机器报告和预算 JSON 已同步，legacy 五轮样本未重测。现有业务路由和可见页面尚不存在；不能把零 async chunk 或空壳无 FCP/LCP 当作未来业务页面达标，业务性能门槛需在实际路由迁移时重新匹配并审查。

## 核验事项和待办

Cloudflare 只读核验发现 Worker 及 Pages preview/production 的 JWT 和 CORS 变量类型为 `plain_text`，CORS 当前是通配符。Pages 项目配置的生产分支为 `main`、output directory 为 `history`、build command 为空；最新成功部署对应 `main@a43eafc`。实际上传内容是否经仓库的 archive 清理、扫描和审批无法由元数据证明。另发现素材本人更新路由可提交 `status` 字段，业务维护人须确认其权限语义。证据、优先级及责任人确认门槛集中记录在[独立安全整改登记](react-migration-security-remediation.md)。

上述情况仅记录为待负责人确认或单独授权的安全/发布事项。本阶段没有修改 JWT/CORS、素材 API、Workers、D1、MCP 或 Pages 配置，也没有把密钥写入文档或前端。

2026-12-13 对 PR #19 当前性能预算复审意见新增的冻结 artifact baseline 比较方式已在 commit `7f9233d` 修复：Markdown 与已测基线核对，当前构建独立与预算上限核对；实际把构建 HTML 缩小 1 字节后预算检查仍通过。新 HEAD React foundation Actions 通过，根 CI 结果以该 HEAD 的正式运行记录为准。第二阶段五项退出条件及外部设备、维护人决定和权限见[迁移规划退出条件表](react-migration-plan.md#第二阶段退出条件均需留证)。最低浏览器范围批准、Safari/iOS 与真实中端手机、Worker/CORS/素材权限/Pages 发布责任人及 MCP 维护人信息需要外部提供；不以模拟测试或 PR 合并替代。

第三阶段第一批 PR #22、第二批 PR #23/#24 按 #19 → #22 → #23 → #24 堆叠；PR #23 和 #24 均纳入第二批，不为批次数量改写分支。PR #24 的 `frontend/src/session/session-manager.ts` 实现 token 入口作用域、身份/权限重验、在途请求终止、epoch/cache 隔离和迟到响应拒绝；`SessionProvider` 通过 `useSyncExternalStore` 暴露状态，外壳在访客状态显示登录入口、恢复期间显示中性状态、已登录时只读显示 API 返回的身份/角色/访问级别并提供退出动作。该 UI 不授权、没有登录/账户管理页面，也未迁移业务查询。React Pages preview 始终是非生产分支部署；最近部署和各 PR 对应的具体 URL、source SHA、静态资源哈希与 Actions 结果以 PR 描述为准。最低浏览器批准、Safari 16.4/iOS Safari 实测、真实移动设备、Worker/CORS/素材权限/Pages 发布来源与 MCP 责任人确认均未关闭；第二阶段仍为“实施中/待验收”，生产切换和第四阶段未开始。

2026-12-13，PR #24 将 SessionProvider 接入外壳。`node --test scripts/session-manager.test.mjs` 的 10 项 synthetic 会话测试、TypeScript、格式检查以及 10 项定向 Playwright shell/session 用例通过；用例在本地拦截合成 `/api/auth/me` 与撤销响应，验证恢复、换号期间隐藏旧身份、服务端角色展示、退出和 320/390/768/1440px 布局，不访问生产服务。新的五轮 React 性能样本来源为 `607e2bfab9dcc2b2adc08429c47c5e17878c1619`：匿名壳 FCP/LCP p75 桌面 860ms、移动模拟 3568ms，JS 424,576B、CSS 13,974B；对应冻结预算已按实测 +5% 体积余量更新，报告 JSON、Markdown 与预算文件逐项一致。Artifact scanner 与完整构建最终在新预算下通过。

GitHub Actions 工作流状态为 active，但目前正式 job 无法开始。PR #19 HEAD `82b2dbf`（run #49122558561/#49122558521）、PR #22 HEAD `7ee2985`（#49133484158/#49133484166）及 PR #23 HEAD `9ab5954`（#49134281496/#49134281497）的 check annotation 明确写明账户最近付款失败或需要提高 spending limit；jobs 的 `runner_id=0`、`steps=[]`。这些 run 未执行代码检查。重启也不会解决账户账单门槛；需账户维护人处理后才能取得正式 Actions 验收。PR #24 最新提交推送后的正式结果另行记录。
