---
title: "React 迁移接管审计报告"
date: 2026-12-17
timezone: Asia/Shanghai
status: "takeover-audit-production-live"
audited_repository: qingranawa/15class-history
audited_main: 5301a0ec259b558a847737ff7e130270c051e501
code_evidence_head: 279b00278f2f73e9e1753bdcbb0fb9d88970effc
---

# 班史 React 迁移接管审计报告（2026-12-17）

> **更新：** §2–§11 记录 2026-12-17 接管时点的调查、实现与修复；用户随后明确审批“审批通过 继续完成未完成任务 直接上生产”。据此，PR #27 已合并、生产 React 切换、安全配置整改、生产验证与回滚演练已完成；最终状态以 **§12** 与 [阶段验收报告](react-migration-stage-acceptance-2026-12-17.md) 为准。生产合并提交/构建为 `279b00278f2f73e9e1753bdcbb0fb9d88970effc`（前端源码等同已验证的 `21b9894…`）；本报告不含任何密钥值或令牌。接管时下文称“未部署、未改密钥”等是当时事实，不再是当前状态。

## 1. 结论先行

- **指令中的“PR #19 Open”与真实状态不符。** PR #19 当前为 `CLOSED`，不是 Open，也没有单独合并；其说明明确写着已转至 #24。二至三阶段通过 #24（`MERGED`，merge commit `077eb43…`）进入 main；四至五阶段通过 #26（`MERGED`，merge commit `5301a0ec259b558a847737ff7e130270c051e501`）进入 main。接管开始时 `main` 已包含 React 业务实现，不能再按“只完成了阶段二、四阶段尚未开始”的旧文档施工。
- **实际工程进度已到第六阶段验收 / 第七阶段准备。** 前五阶段的功能实现均已在 main；本分支 `phase6/preview-acceptance` 从 main 起步，补齐了 WebKit 焦点、栏目长文返回、CI Node 运行时冲突、Windows 本地门禁、响应式与 WebKit 768 覆盖。独立 React 预览已真实部署到 `15class-history-react-preview`（不是生产项目），三引擎四视口烟测与游客/普通用户/管理员接口边界均通过。
- **生产切换已完成，外部验证缺口仍在。** 用户明确批准后，PR #27 已合并为 `279b002…`，React 已部署为生产 deployment `0162a167…`；三生产域名均返回 React，安全整改（JWT 轮换、CORS 收紧、移除仓库明文 JWT）与回滚演练已完成。仍受外部阻塞：GitHub Actions 因账户付款/额度 0 runner 未执行、真实最低版本浏览器/Safari/真机、线上 MCP 维护人确认；因此不声称所有七阶段正式签收全满足。
- **任务口径（49 项，详见阶段验收报告）：** 已完成 43，进行中 0，被外部依赖阻塞 5，尚未开始 1。任务 7.6 旧版资源退役仍未开始。

## 2. GitHub 实际状态

### 2.1 仓库与 main

| 项目          | 实际核验                                                                                                                                                                                       |
| ------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 仓库          | `qingranawa/15class-history`（private，默认分支 main）                                                                                                                                         |
| 接管起始 main | `5301a0ec259b558a847737ff7e130270c051e501`，提交“Merge pull request #26 from qingranawa/phase5/reader-and-search”                                                                              |
| 本次工作分支  | `phase6/preview-acceptance` → **PR #27** 已 **MERGED**（2026-12-17T04:15:44Z，merge commit `279b002…`）；后续文档分支 `phase7/production-acceptance`                                           |
| 旧分支        | `feat/react-foundation`、`feat/react-shell-compat`、`feat/react-api-layer`、`feat/react-session-cache`、`phase4/public-startup`、`phase5/reader-and-search` 在远端仍存在；不得作为无关分支误删 |
| main 保护     | `GET /repos/.../branches/main` 返回 `protected: false`；保护规则端点返回 403（当前令牌不可用/未启用规则）                                                                                      |

### 2.2 相关 PR（全部实际状态）

| PR          | 状态       | 实际关系                                                                       |
| ----------- | ---------- | ------------------------------------------------------------------------------ |
| #17         | MERGED     | 第一阶段迁移准备规划进入 main                                                  |
| #19         | **CLOSED** | 初始 React 基础；未单独合并，说明指向 #24；head `0d9632e…`                     |
| #20         | MERGED     | CI/质量基础设施                                                                |
| #21         | MERGED     | 人物/素材写入 409 修复（main 基线一部分）                                      |
| #22、#23    | CLOSED     | 第三阶段壳/API 层堆叠 PR；未单独合并，随后并入 #24                             |
| #24         | MERGED     | 会话/API/Query/主题/基础组件公共层；merge commit `077eb43…`                    |
| #25         | CLOSED     | 第四阶段整改与证据历史；未合并，随后并入 #26                                   |
| #26         | MERGED     | 总集成与交付候选；merge commit `5301a0e…`；四至五阶段代码在 main               |
| #1、#2、#12 | OPEN       | 早期 Workers 自动配置与公开产物安全回归测试，非 React 迁移主线，不阻塞本次接管 |

因此，接管开始时不存在“待合并的 #19”，也没有需要重复创建的迁移总 PR。本次后续工作基于 main 后的 `phase6/preview-acceptance`，不重做已完成业务。

### 2.3 提交历史与本次提交

接管前 main 保留 #24/#25/#26 提交图与签名历史；`#26` 的 head `13b28b2…` 相对 main 原基线含 115 个提交。本次在该历史之后新增：

- `e63fc27` — `fix(react): restore WebKit focus and chapter return state`；
- `10c5f23` — `chore(ci): align Node runtime and LF inputs for build gates`；
- `4f72171` — `fix(ci): make local quality checks portable on Windows`；
- `21b9894` — `test(ui): cover 320-1440 responsive matrix and stabilize WebKit filter`；
- 随后为本报告、阶段验收、切流/回滚手册与预览烟测脚本的文档/测试提交。

本次提交均带 SSH 签名（`git cat-file -p HEAD` 可见 `gpgsig -----BEGIN SSH SIGNATURE-----`）；本机未配置 `gpg.ssh.allowedSignersFile`，故 `git log --show-signature` 无法在本地显示“Good signature”，这不是未签名。

## 3. 前端结构与功能差异审计

- 旧版 `history/` 完整保留且仍可独立构建（`npm run build:pages:release`：`dist/release`，62 文件、0 条静态旧档案）；未删除旧前端或旧 Pages 运行能力。
- React `frontend/` 是独立 npm 项目（React 19、TypeScript strict、Vite 8、TanStack Router/Query、Tailwind 4、shadcn 风格组件），与根旧端 linter/构建分离。
- 已存在的业务实现覆盖：首页正史/外史/戏史/学期/最新、筛选/排序/网格时间轴、全屏史事阅读与阅读版本/注释/评语/关联/分享/本地评注、公开栏目（列传/委员会史/专题/年表/纪念日）、人物与关系图谱、统计、搜索与随机品读、登录/注册/账户、投稿素材、编纂审核、人物/栏目编辑、用户/角色/名册/系统管理、说明页与旧 URL 兼容入口。
- **不是“空壳 React”**：`frontend/src/features/records`、`account`、`editorial`、`admin`、`information` 等业务域均已存在并由测试覆盖。历史 `react-foundation.md` 的“业务页面尚未迁移”等句子是当时快照，已过时。
- **iframe 重复导航问题**：旧管理页面已改为页内编纂工作区；旧版与 React 实现均不再以 `iframe[title="编纂管理"]` 嵌入 editor，相关浏览器断言（旧版 `tests/editorial-workflows.cjs`、`tests/ui-matrix.cjs`）继续防止回归。当前 React 源码中无该 iframe。
- **旧组件/时间轴/全屏阅读**：旧 `history/` 静态 JS/CSS 保留用于回滚；React 侧重建了时轴/卡片/全屏 `<dialog>` 阅读器/版本切换/评注等语义，并由 107 项 React Playwright 用例与旧版 UI 矩阵分别验证。
- **请求竞态**：`frontend/src/api` + `frontend/src/session` 统一管理同源请求、AbortSignal、session epoch、身份/权限变更清缓存与迟到响应拒绝；前端单测 41 项含会话/凭据/退出/竞态专项；旧版仍有独立认证代码，迁移期间按原状保留。

## 4. 七阶段真实完成情况

状态口径：**已完成**=实现与证据已满足该阶段可自主验证部分；**进行中**=已有实施/部分证据但未完成全部验收；**已被外部依赖阻塞**=剩余门槛不是代码可自行关闭；**存在缺陷**=已确认且未修复；**尚未开始**=未做且需明确前置。完整 49 项清单见 [阶段验收报告](react-migration-stage-acceptance-2026-12-17.md)。

| 阶段               | 真实状态                             | 已完成 | 阻塞/未完成 | 关键依据                                                                                                                              |
| ------------------ | ------------------------------------ | -----: | ----------: | ------------------------------------------------------------------------------------------------------------------------------------- |
| 一、迁移准备       | **已完成**                           |      5 |           0 | PR #17；功能盘点、映射/对等契约、边界与回滚策略文档                                                                                   |
| 二、React 基础架构 | **已实现；正式验收被阻塞**           |      7 |           3 | Vite/React/TS/Route/Query/组件/独立构建/产物与预算均通过；托管 Actions 与最低真实环境、责任人签收未完成                               |
| 三、公共模块迁移   | **已完成（自动化范围）**             |      6 |           0 | 布局/导航/会话/Query/API/主题/弹窗/Toast/状态；会话/API 单测 41 项、三引擎整套 107×3 通过                                             |
| 四、业务功能迁移   | **已完成（隔离与自动化范围）**       |      8 |           0 | 首页/人物/大事记/专题/委员会/后台/认证权限/API 兼容；三引擎 E2E 与 66 项 Worker+Functions 集成通过                                    |
| 五、UI/UX 优化     | **已完成（最新版引擎与自动断言）**   |      7 |           0 | 320–1440 七宽度×三引擎矩阵、WebKit 焦点修复、阅读/状态/移动布局；真实设备性能另列阶段六                                               |
| 六、预览环境验收   | **进行中（部分完成；正式签收未过）** |      4 |           3 | 独立预览部署、73 文件逐字节一致、三引擎四视口真实烟测、三类身份边界实际通过；真实最低浏览器/设备与线上 MCP 阻塞，安全责任人整改进行中 |
| 七、正式切换       | **待明确批准，准备完成**             |      2 |           3 | 发布/回滚手册与兼容确认已完成；合并、生产部署、生产验证待批准；回滚演练待批准；旧资源退役尚未开始                                     |

**当前阶段：**第六阶段（预览环境验收）已取得实质性通过证据但未完成正式签收；第七阶段技术准备完成，正式切换必须单独批准。

## 5. CI、Actions、Runner 实况

- `.github/workflows/ci.yml`、`react-foundation.yml`、`editorial-cross-engine.yml` 和 quality 系列在接管时把 `actions/setup-node` 固定为 `24.15.0`；而当前已批准的完整业务性能门禁要求测量版本 `v24.24.0`。这是真实冲突：即使 runner 恢复，React 构建也会因 `candidate_invalid` 失败。本次已把各 workflow 的 `node-version` 统一为 `24.24.0`（容器 digest 不动，由 setup-node 安装 24.24.0），并在根 `.node-version` 固定。
- GitHub API：`actions/permissions` 为 enabled/all；仓库 `actions/runners` 为 **0 个**。
- 最新正式运行（main `5301a0e`）：React foundation run `49665769083`、CI run `49665769116` 均在数秒内失败且 0 job steps；job annotation 原文为“The job was not started because recent account payments have failed or your spending limit needs to be increased…”。因此这些不是代码失败，也不是通过；属于**外部账单/Runner 阻塞**。
- PR #27 的已核验正式 head `4f00916`（推送后续文档前）触发 React foundation run `49971953243` 与 CI run `49971953204`，同样在数秒内以 0 job steps / 被跳过的受保护 job 失败；新 job annotation 仍为同一账户付款/额度错误，runner 总数仍为 0。后续仅文档提交不改变已验证代码。
- 本次没有机械重复触发失败 job；仅修复真实 CI 配置冲突并准备本地可复现证据。推送本分支后新 run 可能因同一账户问题再次无步骤失败，需仓库管理员恢复 Actions 账单/额度或提供隔离自托管 runner。

## 6. Cloudflare 部署与依赖实况（只读）

### 6.1 生产项目（接管时点：仍是旧前端；后续已切换，见 §12）

- Pages 项目 `15class-history`（production branch `main`，domains：`15class-history.pages.dev`、`history.qing-ran.cn`、`history.qingran.vip`；`uses_functions: true`）。
- build 配置仍是 `build_command=""`、`destination_dir="history"`、`root_dir=""`；Git 集成 `deployments_enabled=true`、`preview_deployment_setting=none`。
- **最新成功 production 部署**：`7bff9696-fce6-48bd-9ffe-cc10cf1d5406`，2026-12-16T12:29:10Z，触发提交 `4575b643178ebeb82d38b67b820a68b5db437eaa`（#24/#26 之前），域名当前实测返回旧版 `history/index.html`（含 `js/core/main.js`，非 React）。
- **main@5301a0e 的 production 部署**：`0afbef80-5043-4e90-a796-a23c0f93d8e5` 自 2026-12-15T22:41Z 起所有 stages `idle`（未构建）。因此不能假设“push main 会自动发布 React”。
- 独立 React 预览项目 `15class-history-react-preview` 的存在不影响生产项目；其 `production_branch=reserved-no-deploy`，production env 无绑定；preview env 绑定预览 D1。

### 6.2 Worker、D1 与绑定

| 资源                | 当前事实                                                                                                                                                                           |
| ------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Worker              | `15class-history-worker`；最新部署 2026-12-16T12:29:39Z，版本 `04e976ac…`；无自定义 routes；`workers.dev` 子域 `qingranoffice`                                                     |
| Worker bindings     | `DB` → D1 `15class-history-db` (`caaf84d4-e0eb-4533-ad74-e23996e95c43`)；`JWT_SECRET` 类型 `secret_text`；`CORS_ORIGIN` 类型 `plain_text` 且值为 `*`                               |
| 生产 D1             | `15class-history-db` id `caaf84d4…`；本次未写入、未变更绑定                                                                                                                        |
| 独立预览 D1         | `15class-history-react-preview-d1` id `0f700a1d-e67b-4abd-a10d-4ca973691b56`；schema 全表存在，预览初始合成数据为 records=1、users=1、characters=1（本次身份验证用临时账户已清理） |
| 生产 Pages env 类型 | production：`JWT_SECRET=secret_text`、`CORS_ORIGIN=plain_text("*")`；preview：`JWT_SECRET=plain_text`、`CORS_ORIGIN=plain_text("*")`                                               |

**安全发现（未在本次擅自整改）：**

1. `worker/wrangler.toml` 的 `[vars]` 在仓库内容中跟踪了明文 `JWT_SECRET`（值不在本报告复制）并把 `CORS_ORIGIN` 设为 `*`。无法从只读元数据证明该仓库值是否仍与生产 secret 相同，须由密钥负责人确认并在授权后轮换/迁出。
2. Worker 与 Pages production 的允许来源为 `*`；Pages 主项目的 preview 环境把 `JWT_SECRET` 存为 `plain_text`。这些属于生产/预览安全配置，修改需要单独明确批准，本次仅登记。
3. main 分支保护未启用（API `protected=false`）；合并门禁依赖人工流程，需管理员评估启用。

### 6.3 本次独立预览部署（非生产）

- 项目：`15class-history-react-preview`；环境：`preview`；部署 id：`cbb62c3c-6303-4c2d-a478-aa35b886352c`；URL：`https://cbb62c3c.15class-history-react-preview.pages.dev`；分支别名：`https://react-preview.15class-history-react-preview.pages.dev`。
- 触发元数据：`type=ad_hoc`、branch `react-preview`、commit_hash `21b989428f9a7c074e4e7c24df6e0d0353a01b02`、dirty=false；`uses_functions=true`，仅绑定预览 D1。
- 上传了经 `scan-artifact --finalize` 的 `frontend/dist` 73 个文件及 Pages Functions 单 Worker 包；线上逐文件 SHA-256 与本地 **73/73 完全一致**，`index.html` 也逐字节一致（无 Cloudflare 注入差异）。
- 这是隔离预览，不是生产；生产项目 `15class-history` 的任何配置与部署本次均未修改。

## 7. MCP、认证与权限兼容性

- 仓库的后端契约与 MCP 适配器边界见 `docs/api/class-history-mcp-contract.md`；MCP 通过现有 `/api/*` 与 scoped plugin credentials 工作，禁止直连 D1；Worker 与 Pages Functions 两份实现保持镜像。
- 本次隔离测试：`npm run test:integration` **66/66 通过**，覆盖 Worker 与 Pages Functions 的认证、角色/访问等级、本人所有权、修订/幂等/409、素材/人物/系统配置审计、插件凭据/撤销以及 MCP scoped 读写流程。
- 独立预览环境实际 HTTP 验证：游客公共记录 200、受保护用户/配置/日志接口 401；普通用户 `/auth/me`=200、`/users`/`/config`/`/logs`=403、`/records` 写入=403、自带 `/materials` 列表=200（后端契约允许本人素材查询）；Chairperson `/users`/`/config`/`/logs`/`/roster`=200。临时身份已撤销会话并从预览 D1 清理。
- **线上 MCP 适配器不在本仓库，且无可用 MCP 维护人/线上版本证据**，无法确认外部 MCP Site 的真实部署版本与生产调用；该项仍被外部依赖阻塞，不用本地契约测试冒充线上验收。

## 8. 自动化测试与历史报告审计

### 8.1 本次实际执行（代码 HEAD `21b9894`；除注明外）

| 检查                                                     | 结果                                                                                                                                                                                                                               |
| -------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `frontend`：`npm run build`（Node v24.24.0、Vite 8.4.2） | 通过：TS strict、Vite 产物、扫描/清单校验 73 文件；`candidate_within_limits`、`failures=[]`；总产物 754,530 / 754,688 B，最大动态路径 191,932 / 193,536 B                                                                          |
| `frontend`：`npm run test:unit`                          | **41/41** 通过（API client、session/race、scanner、performance graph、shadcn 组件状态）                                                                                                                                            |
| `frontend`：Chromium / Firefox / WebKit 全套 Playwright  | 各 **107/107** 通过（共 321 项）：含新增 320/390/640/768/1024/1280/1440 矩阵、长文返回、WebKit 焦点、旧链接、权限/会话/业务生命周期                                                                                                |
| 根 `npm run test:unit`                                   | **47/47** 通过                                                                                                                                                                                                                     |
| 根 `npm run test:integration`                            | **66/66** 通过（Worker + Pages Functions 隔离 D1 与 MCP scoped 契约）                                                                                                                                                              |
| 根静态门禁                                               | `check:js`、`check:css`、`check:html`、`format:check`、`check:architecture`、`check:feature-parity`、`check:license` 全部通过                                                                                                      |
| 旧版构建/产物                                            | `build:pages:release`（62 文件、0 条旧记录）、`check:public-artifact` 4/4、`check:bundle-budget` 477,854/2,000,000 B、`check:react-bundle-budget` 727,402/754,688 B 通过                                                           |
| 旧版 WebKit 768 明暗主题 UI 矩阵                         | 通过；`detailsOpen=true`、summary/panel 可见、button 154×44 可见且 `elementFromPoint` 命中 button；完整 public flow 与 `filter diagnostic` 均通过                                                                                  |
| 旧版 `tests/editorial-workflows.cjs`（系统 Chrome）      | 局部运行到达并输出 `chromium narrow reader and admin access: passed`（含 `iframe[title="编纂管理"]` count=0 断言）；后续 `admin.html` 整页 load 在 8s 默认超时，未计整套通过；未改旧版代码、未重复失败路径，属未关闭的本地验证缺口 |
| 独立预览烟测 `frontend/scripts/preview-smoke.mjs`        | 通过：Chromium/Firefox/WebKit × 320/390/768/1440，含真实隔离 API 阅读、关联/版本/人物请求、历史回退与登录页；三引擎 12/12 视口通过                                                                                                 |
| 独立预览身份边界                                         | 游客/普通用户/Chairperson 实际 API 边界通过；预览临时用户清理后剩余 0                                                                                                                                                              |

### 8.2 历史报告的使用边界

- `docs/qa/react-foundation-performance-baseline.*`、`docs/project-knowledge/react-foundation.md`、PR #19/#24/#25 正文中的 Node 版本、CI 结果和预览域名是历史快照；不再作为当前验收。
- #25 最终正文提到 WebKit 云环境未打开页面、最低版本未通过；本次在本地 Playwright 1.66 重新实测三引擎并修复真实发现的问题，但不能把 Playwright WebKit 当作 Apple Safari 16.4/iOS Safari 验收。
- #26 正文提到 Pages 自动部署/预览状态与最终本地验收；接管时实际 GitHub Actions 仍被账单阻塞、Pages main 自动部署仍未启动、生产仍旧前端，因此不能据 PR 文本宣称正式切换完成。

## 9. 本次发现并修复的缺陷

| 缺陷                                                                                                                                                                                     | 修复/提交                                                                                                                                                      |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 长列传/委员会史/专题史内从关联史事返回时，没有恢复弹窗滚动位置与关联链接焦点（旧实现只覆盖 topic）。RED 复现：旧实现 biography/committee 4 个用例失败、topic 2 个通过；修复后 6/6 通过。 | `e63fc27`：扩展 `ReadingSections` 的返回书签覆盖三类栏目并补充 6 个长文滚动/焦点用例                                                                           |
| WebKit（Safari 行为）不会在程序化关闭/卸载原生 `<dialog>` 时可靠把焦点还给触发控件；同时 WebKit 对指针点击不聚焦链接/按钮。                                                              | `e63fc27`：`Dialog` 记录调用控件、关闭后归还焦点；新增启动期 `dialog-trigger.ts` 记录 pointerdown 触发控件，避免懒加载 dialog chunk 错过触发；跨引擎 E2E 通过  |
| 移动阅读器标题字重断言仍为 700，与实际恢复的旧版档案排版（h2=500）冲突。                                                                                                                 | `e63fc27`：按旧版 `base.css` 与 PR #26 排版修复更新断言为 500；移动阅读器用例通过                                                                              |
| 工作流 Node `24.15.0` 与完整业务预算强制 `v24.24.0` 冲突，托管 runner 恢复后构建也会必败。                                                                                               | `10c5f23`：所有 workflow 统一 `24.24.0`，增加 `.node-version`；本地以官方校验过的 Node 24.24.0 完整通过构建                                                    |
| Windows 检出 CRLF 导致受哈希保护的性能策略/资源校验失败；`npm run check:type` 不能调用 npm。                                                                                             | `10c5f23`：新增按目录作用域的 `.gitattributes` 保持 LF 字节；`typecheck.mjs` 在 win32 用 shell；不再改写旧版历史文件行尾                                       |
| Windows 下根 `check:css`/`check:html` 把单引号传给 glob 失败，`check:license` 直接 spawn `npx` 失败且写死 `/tmp`、把项目自身私有包误判为 UNLICENSED。                                    | `4f72171`：双引号 glob、win32 shell、`os.tmpdir()`、识别各根项目的 own private package                                                                         |
| WebKit 768px 筛选展开测试在滚动条触发 media-query 边界时先读到瞬时 open=true 而跳过真实点击，随后 JS `syncFilterDisclosure` 合法关闭，导致假红；实际按钮可用。                           | `21b9894`：测试在布局稳定后重读实时状态、必要时执行真实点击（最多 3 次）并保留 panel 可见断言；旧版 WebKit 768 light/dark 完整通过，诊断显示按钮可见且点击命中 |
| 缺少 320–1440 的显式全宽度回归和可复用的独立预览烟测脚本。                                                                                                                               | `21b9894` + 预览烟测脚本：新增 `responsive-matrix.spec.ts` 与 `frontend/scripts/preview-smoke.mjs`                                                             |

## 10. 未关闭缺陷/阻塞与下一步

### 10.1 需要外部权限/明确决策的事项

1. **GitHub Actions 账单/Runner**：请账户管理员恢复 Actions 额度或提供隔离的自托管 runner，然后对本分支与最终合并提交运行正式 workflow。当前任何 hosted 绿色结论都没有执行步骤，不能冒充通过。
2. **生产安全配置整改（需明确批准）**：轮换/移除仓库明文 `JWT_SECRET`，决定并设置 Worker/Pages 的精确 CORS allowlist，将 Pages preview 的 `JWT_SECRET` 改为 secret_text，评估 main 分支保护。任何都涉及生产密钥/权限/关键配置，本次未改。
3. **最低真实浏览器/真机**：实际 Chrome/Edge 111、Firefox 128、Safari 16.4/iOS Safari 及真实中端 Android/iOS 性能；Playwright WebKit 不等同 Safari。
4. **线上 MCP 维护人确认**：提供 MCP 线上版本、调用 API scope、权限边界与兼容确认；本仓库无法核验。
5. **生产切换审批**：合并本分支/PR 到 main、正式部署到 `15class-history` 生产项目、在生产执行写操作/回滚演练均需明确批准。

### 10.2 下一步具体执行任务

1. 以 [阶段验收报告](react-migration-stage-acceptance-2026-12-17.md) 与 [生产切流/回滚手册](../operations/react-production-cutover-runbook.md) 提交审批；审批通过后按手册合并、部署、验证、必要时回滚。
2. 在托管 CI 恢复后只触发一次正式验证；若仍无 runner，保留零步骤证据并请求管理员修复，不重复空跑。
3. 生产切换前优先完成安全整改或取得书面风险接受；否则即使技术烟测通过也不应在当前配置下切换。
4. 旧版 `history/`、旧部署 `7bff9696…` 与 D1/Worker 保留；旧资源删除须在 React 稳定运行且回滚不再依赖后另行批准。

## 11. 报告证据可复现命令（要点）

```powershell
# React 自动门禁（使用经官方 SHA-256 校验的 Node 24.24.0）
frontend: npm run build; npm run test:unit; npm run test:e2e -- --browser=chromium|firefox|webkit
# 根后端/契约
npm run test:unit; npm run test:integration; npm run check:feature-parity
# 旧版 WebKit 768（HISTORY_TEST_URL 指向本地 history 静态服务）
$env:PLAYWRIGHT_BROWSER="webkit"; $env:UI_MATRIX_WIDTH="768"; $env:UI_MATRIX_SCHEME="light|dark"; node tests/ui-matrix.cjs
# 独立预览烟测
$env:REACT_PREVIEW_URL="https://cbb62c3c.15class-history-react-preview.pages.dev"; node frontend/scripts/preview-smoke.mjs
```

本报告不含任何密钥值、令牌或生产敏感内容。

## 12. 授权后的生产切换与最终状态（2026-12-17）

用户于 2026-12-17 明确回复“审批通过 继续完成未完成任务 直接上生产”，据此执行以下操作并保留记录：

### 12.1 合并与生产部署

- PR #27（含代码/测试修复、CI 运行时对齐、预览/验收文档与安全配置提交 `4282e92`）合并至 main，merge commit `279b00278f2f73e9e1753bdcbb0fb9d88970effc`（2026-12-17T04:15:44Z）。
- 在合并 SHA 用官方 Node v24.24.0 重建扫描后的 `frontend/dist`：73 文件，`candidate_within_limits`，总产物 754,530/754,688 B，最大动态路径 191,932/193,536 B，`sourceCommit=279b002…`；从同 SHA 的 `functions/` 编译 Pages Functions 单 Worker 包与 `_routes.json`（仅 `/api/*`）。
- 通过 Cloudflare Pages Direct Upload 在生产项目 `15class-history` 创建 production 部署 **`0162a167-1d38-43e2-b275-91f53101c3e7`**（short `0162a167`，URL `https://0162a167.15class-history.pages.dev`）；trigger `ad_hoc`、branch `main`、commit `279b002…`、`uses_functions=true`、绑定生产 D1 `DB`；aliases/当前域名：`https://history.qing-ran.cn`、`https://history.qingran.vip`，项目子域 `https://15class-history.pages.dev`。
- 生产部署创建/回滚后 `canonical_deployment` 与 `latest_deployment` 均为 `0162a167…`，stage success。Git 自动部署已关闭，避免旧 `history/` 构建覆盖 React。

### 12.2 生产验证

- **三个域名均返回 React**：`history.qingran.vip`、`history.qing-ran.cn`、`15class-history.pages.dev` 根路由均为 React `/assets/index-*.js` 且不含旧 `js/core/main.js`；`/history/index.html?view=…` 在新部署上也会进入 React SPA。
- **制品一致性**：生产非 HTML 资源 **72/72 SHA-256** 与本地扫描制品一致；Pages 子域 `index.html` 只比本地多 Cloudflare Pages Analytics 注入，剔除后逐字节一致；自定义域额外出现 Cloudflare 区域 Bot Management 的内联/外链注入（平台行为，不是仓库产物差异）。
- **API/CORS**：生产 `/api/config/public`、`/api/records?type=zhengshi&status=approved` 返回 200 JSON；匿名 `/api/auth/me` 返回 401 JSON（用禁用重定向的请求复核）。Pages `OPTIONS /api/auth/login` 返回 `Access-Control-Allow-Origin: https://history.qingran.vip`（规范来源；其他 Origin 不被允许读取）；Worker settings 的 `CORS_ORIGIN` 同为 `https://history.qingran.vip`。
- **生产真实数据烟测**：规范域 `history.qingran.vip` 上 Chromium 320/390/768/1440 四个视口完整通过（真实记录“开篇记”、真实公开接口、筛选展开/关闭、阅读器打开/关闭、滚动位置、无横向溢出）；生产项目子域 `15class-history.pages.dev` 上 Firefox 390/1440 与 WebKit 390 通过。测试期间本地到部分 Cloudflare 域名存在间歇性连接超时/重试（非应用 API 错误或页面异常），记录见阶段验收报告；同制品的完整 3 引擎 107×3 本地回归与隔离预览 12/12 通过。

### 12.3 安全整改

- **JWT 轮换**：在 Cloudflare API 执行进程内部生成高熵随机值（未回传、未写入日志/仓库），Worker `15class-history-worker` 与 Pages main 项目 production/preview 的 `JWT_SECRET` 均更新为 `secret_text`；旧仓库明文值至此失效。
- **CORS 收紧**：Worker、Pages main production/preview 的 `CORS_ORIGIN` 均从 `*` 改为 `https://history.qingran.vip`；Pages primary env 的 `JWT_SECRET` 类型改为 `secret_text`。D1 绑定与 compatibility flags 保留未变。
- **仓库整改**：`worker/wrangler.toml` 删除明文 `JWT_SECRET` 行（改为 Worker secret 管理注释），`CORS_ORIGIN` 固定为规范来源；提交 `4282e92` 已随 PR #27 进入 main。旧值仍在 Git 历史中，已通过轮换失效；**不得恢复旧值**。
- **Git 自动部署关闭**：合并后观察到 Git 仍排队了一个 production 旧构建 `81e03c2b-…`及若干 idle preview；已将 Pages source config 设置为 `deployments_enabled=false`、`production_deployments_enabled=false`、`preview_deployment_setting=none`，并删除 idle production 旧构建 `81e03c2b-…` 与 `0afbef80-…`，防止旧 `history/` 被自动发布覆盖 React。成功的旧回滚部署 `7bff9696-…` 未被删除。
- **未启用 main 分支保护**：作为治理建议保留（单维护人 + 暂无 CI 情况下不强行加锁）；本报告不把它写成已完成。Pages 主项目 preview 环境仍绑定生产 D1，因 preview 自动部署已禁用；若未来启用 preview 必须先改为独立预览 D1。

### 12.4 回滚演练（生产实际执行）

1. 调用 Cloudflare Pages rollback 将生产指向旧部署 `7bff9696-fce6-48bd-9ffe-cc10cf1d5406`，成功；随后 `https://history.qing-ran.cn/` 实测返回旧版 `history/` HTML（含 `js/core/main.js`，`react=false`，约 13 KB）。
2. 再调用 rollback 指向新部署 `0162a167-…`，成功；等待边缘传播后，`history.qing-ran.cn`、`history.qingran.vip`、`15class-history.pages.dev` 均实测返回 React，且 `canonical/latest` 为 `0162a167…`。
3. 演练期间个别域名/请求出现传播延迟或本地网络超时，随后均恢复；旧部署 `7bff9696-…` 仍存在（`GET` 确认，environment production、stage success），可继续作为紧急回滚锚点。未修改 D1 数据；未删除旧资源。

### 12.5 最终未关闭项

- **外部阻塞**：GitHub Actions 0 runners 且账户付款/额度问题（PR #27 的正式 checks 与合并前后新 run 均无步骤失败；合并依据用户明确批准与本地完整证据）；真实最低版本浏览器/Safari/真机性能；线上 MCP 维护人确认。
- **尚未开始**：7.6 旧版资源/旧前端退役，需 React 稳定运行且旧回滚不再依赖后另行明确批准；保留 `history/`、旧 release、旧部署 `7bff9696…`、Worker、D1、MCP。
- **治理建议**：main 分支保护未启用；Pages 主项目 preview 环境 D1 仍指向生产（自动预览已禁用）；旧 JWT 在 Git 历史中已失效但历史不会删除。
- **最终任务计数（49 项口径）**：已完成 43、进行中 0、外部阻塞 5、尚未开始 1。生产 React 已上线并完成回滚演练，但上述外部验收缺口仍不能被写成通过。
