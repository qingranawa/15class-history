---
title: "React 迁移七阶段验收与接管进度报告"
date: 2026-12-17
timezone: Asia/Shanghai
repository: qingranawa/15class-history
branch: phase7/production-acceptance
code_evidence_head: 279b00278f2f73e9e1753bdcbb0fb9d88970effc
---

# 班史 React 迁移阶段验收报告（2026-12-17）

## 当前汇报

| 项目                   | 状态                                                                                                                                                                                                                                                                         |
| ---------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 当前阶段               | **第七阶段：生产切换、生产验证与回滚演练已完成（React 生产已上线）**；托管 CI、真实最低版本浏览器/真机与线上 MCP 仍为外部阻塞；旧资源退役尚未开始                                                                                                                            |
| 任务口径               | 49 项：**已完成 43**、**进行中 0**、**被外部依赖阻塞 5**、**尚未开始 1**                                                                                                                                                                                                     |
| 未完成任务数           | **6**（外部阻塞 5 + 尚未开始 1）                                                                                                                                                                                                                                             |
| 当前阻塞               | GitHub Actions 账单/0 Runner；真实最低版本浏览器/Safari/真机性能；线上 MCP 维护人确认；旧资源退役需稳定后另行批准                                                                                                                                                            |
| 验证代码 HEAD          | 生产合并提交/构建 `279b00278f2f73e9e1753bdcbb0fb9d88970effc`（其前端源码等同已验证的 `21b9894…`；另含安全配置提交 `4282e92…`）。后续文档提交不改变前端源码或生产部署。                                                                                                       |
| 初始 main              | `5301a0ec259b558a847737ff7e130270c051e501`（#26 合并提交；#19 当前为 CLOSED）                                                                                                                                                                                                |
| 分支 / PR              | **PR #27 已于 2026-12-17 MERGED**（用户明确批准，merge commit `279b00278f2f73e9e1753bdcbb0fb9d88970effc`）；后续仅文档更新分支 `phase7/production-acceptance`                                                                                                                |
| Actions / CI           | 仍为 0 runner；PR #27 最终 head `0576ca3` 的 React foundation `49972371055`/CI `49972371051`、以及 `4f00916` 的 `49971953243`/`49971953204` 均因账户付款/额度失败且零步骤。合并已按用户批准执行，但托管 CI **未通过**，仍待管理员恢复额度/runner 后补验                      |
| Runner                 | 0 个仓库 runner；未启用/未伪造自托管 runner                                                                                                                                                                                                                                  |
| 自动化结果（最终代码） | React 构建通过（73 文件、754,530/754,688 B）；React 单测 41/41；React E2E Chromium/Firefox/WebKit 各 107/107；根单测 47/47；根集成 66/66；旧版 WebKit 768 light/dark 通过；独立预览三引擎×四视口 12/12；生产真实数据烟测 Chromium 4/4、Firefox 2/2、WebKit 1/1；回滚演练通过 |
| 下一步                 | ①管理员恢复 GitHub Actions 额度/提供正式 runner 补验；②补最低真实浏览器/真机与线上 MCP 证据；③持续监控生产（当前 deployment `0162a167…`）；④稳定运行后再另行批准旧版退役                                                                                                     |

## 交付物索引

- [接管审计报告](react-migration-takeover-audit.md)
- [独立预览部署烟测脚本](../../frontend/scripts/preview-smoke.mjs)
- [生产切流与回滚手册](../operations/react-production-cutover-runbook.md)
- 规划基线：[React 迁移规划](../project-knowledge/react-migration-plan.md)（历史正文保留，顶部已标注被本报告取代的状态）

## 49 项任务清单与计数

### 第一阶段：迁移准备 — 5 完成 / 0 未完成

| 编号 | 任务                       | 状态   | 证据                                                                               |
| ---- | -------------------------- | ------ | ---------------------------------------------------------------------------------- |
| 1.1  | 确认迁移规划并固定架构选型 | 已完成 | `docs/project-knowledge/react-migration-plan.md`；PR #17 MERGED                    |
| 1.2  | 旧版功能盘点               | 已完成 | 同规划 §3/§5；旧 `history/` 全量保留                                               |
| 1.3  | 功能映射表/对等契约        | 已完成 | `docs/qa/feature-parity-contract.json`；`check:feature-parity` 9 capabilities 通过 |
| 1.4  | 迁移边界与不回写后端约定   | 已完成 | 本次未改 `worker/`、`functions/`、`worker/schema.sql` 或 MCP 契约；旧前端完整保留  |
| 1.5  | 回滚策略                   | 已完成 | 生产回滚锚点 `7bff9696…` 保持在线旧前端；切流/回滚手册                             |

**阶段交付/验收结论：** 已完成，规划与功能对等契约可作为后续验收基线。

### 第二阶段：React 基础架构 — 7 完成 / 3 阻塞

| 编号 | 任务                                      | 状态               | 证据                                                                                             |
| ---- | ----------------------------------------- | ------------------ | ------------------------------------------------------------------------------------------------ |
| 2.1  | Vite + React + TypeScript strict          | 已完成             | `frontend/` 独立项目；TS 无错误；Vite 8.4.2 构建通过                                             |
| 2.2  | 路由系统与兼容入口                        | 已完成             | TanStack Router；`legacy-shell.spec.ts` 11 项；旧 `.html` 入口/历史回退覆盖                      |
| 2.3  | Query Provider 与统一客户端               | 已完成             | `app/providers.tsx`、`api/query-client.ts`；API/会话单测通过                                     |
| 2.4  | 基础组件与样式/token                      | 已完成             | Tailwind 4 + shadcn 风格 Button/Dialog/Toast/状态；组件 smoke 通过                               |
| 2.5  | 独立构建与产物扫描/清单                   | 已完成             | `scan-artifact --prepare/--finalize/--verify`；73 文件；bundle 检查通过                          |
| 2.6  | 性能预算/完整业务门禁                     | 已完成             | Node 24.24.0 下 `candidate_within_limits`；总 754,530/754,688 B、最大动态 191,932/193,536 B      |
| 2.7  | 修复 CI 工作流 Node 运行时冲突            | 已完成             | 提交 `10c5f23`；workflow 统一 24.24.0；本地同版本验证                                            |
| 2.8  | GitHub 托管 CI 正式执行                   | **被外部依赖阻塞** | Actions run 49665769083/49665769116 零步骤；annotation：付款失败/额度；runners=0                 |
| 2.9  | 最低版本真实浏览器、Safari/iOS 与真机性能 | **被外部依赖阻塞** | 本次 Playwright 三引擎仅证明测试构建；无 Chrome/Edge 111、Firefox 128、Safari 16.4、真实中端设备 |
| 2.10 | 安全/发布/MCP 责任人签收                  | **被外部依赖阻塞** | 需维护人确认 CORS/JWT、Pages 发布责任与线上 MCP；本次已提供证据但无签署人                        |

**阶段交付/验收结论：** 实施完成，**待专项验收**。不能把本地三引擎通过或零步骤的托管 run 写成阶段验收通过。

### 第三阶段：公共模块迁移 — 6 完成 / 0 未完成

| 编号 | 任务                                 | 状态   | 证据                                                                                  |
| ---- | ------------------------------------ | ------ | ------------------------------------------------------------------------------------- |
| 3.1  | 公共布局、导航与入口外壳             | 已完成 | `AppShell`/导航/跳转链接；三引擎 E2E                                                  |
| 3.2  | 通用组件、主题、弹窗、通知与状态     | 已完成 | Button/Dialog/Toast/state/theme；本次补 WebKit 焦点归还                               |
| 3.3  | 共享 API client 与 Query             | 已完成 | 同源/身份/Abort/no-store/409/Zod；API 单测                                            |
| 3.4  | 会话、缓存隔离与异步竞态             | 已完成 | `session-manager` + 41 项 React 单测中的会话/竞态专项；账号切换/迟到响应/退出交错通过 |
| 3.5  | 旧 URL、view/reading/redirect 等兼容 | 已完成 | `legacy-routing.ts`、`legacy-shell`/栏目深链用例                                      |
| 3.6  | 三引擎回归基线                       | 已完成 | 107×3 全套通过；本次新增焦点与响应式                                                  |

**阶段交付/验收结论：** 工程验收通过（自动化范围）；正式责任人签收归并到统一阶段门槛记录。

### 第四阶段：业务功能迁移 — 8 完成 / 0 未完成

| 编号 | 任务                                       | 状态   | 证据                                                                                                                                                                                                                                |
| ---- | ------------------------------------------ | ------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 4.1  | 班史首页/正史/外史/戏史/学期/最新/排序布局 | 已完成 | `ArchiveHome` 等；E2E 覆盖 URL/筛选/网格/错误                                                                                                                                                                                       |
| 4.2  | 人物与人物档案/图谱/导出                   | 已完成 | `People`/`PeopleGraph`；`public-insights`/组件 stress                                                                                                                                                                               |
| 4.3  | 大事记/年表筛选                            | 已完成 | 年表公开源、实际 API 参数、栏目深链                                                                                                                                                                                                 |
| 4.4  | 专题史/关联阅读                            | 已完成 | `ReadingSections`/`ChapterReader`；长文返回 6 项                                                                                                                                                                                    |
| 4.5  | 委员会史                                   | 已完成 | 公开/撤回/权限过滤、版本/评论/关联；E2E                                                                                                                                                                                             |
| 4.6  | 后台管理（编纂/人物/名册/系统/全状态）     | 已完成 | React `business-lifecycle`、admin-all-records、formal-admin-functions E2E 通过；React 源码无旧管理 iframe；旧版局部运行验证 `chromium narrow reader and admin access: passed`（含 iframe count=0），旧版后续用例 load 超时见审计 §8 |
| 4.7  | 认证、角色、访问等级、本人所有权           | 已完成 | 账号 E2E；根集成 66/66；独立预览实际三身份边界                                                                                                                                                                                      |
| 4.8  | 现有 Workers/Pages Functions API 兼容      | 已完成 | 无后端源码/契约修改；Worker+Functions 隔离 D1 66/66；MCP scoped 凭据流程                                                                                                                                                            |

**阶段交付/验收结论：** 业务实现与隔离/自动化验收通过；真实生产数据的只读核对/最终签收归入第七阶段审批。

### 第五阶段：UI/UX 优化 — 7 完成 / 0 未完成

| 编号 | 任务                        | 状态   | 证据                                                                                                             |
| ---- | --------------------------- | ------ | ---------------------------------------------------------------------------------------------------------------- |
| 5.1  | 统一设计系统/token/状态组件 | 已完成 | Tailwind/theme/global/dialog/toast 样式；组件 smoke                                                              |
| 5.2  | 移动端适配                  | 已完成 | 320/390/640/768/1024/1280/1440 × 三引擎；公开首页与列传页无横向溢出                                              |
| 5.3  | 阅读体验/全屏阅读/排版      | 已完成 | 全屏 dialog、阅读版本/注释/评语；对照旧版修复字重/字体、返回焦点                                                 |
| 5.4  | 页面交互与筛选/导航         | 已完成 | 三引擎筛选/导航/历史回退；旧版 WebKit 768 light/dark 实际点击通过                                                |
| 5.5  | 加载/错误/空状态            | 已完成 | `states.tsx` + 业务用例：失败保持隐藏/重试/迟到响应；三引擎通过                                                  |
| 5.6  | 无障碍/键盘/焦点/减少动效   | 已完成 | skip link/键盘/`focus-visible`/dialog 焦点归还；WebKit Safari 默认 Tab 链接差异在测试中显式说明并验证 Enter 路径 |
| 5.7  | 性能优化（代码/分包/预算）  | 已完成 | 完整业务分包与预算门禁；延迟加载 account/图/分享等；构建 754,530/754,688 B；真实设备另列 2.9/6.5                 |

**阶段交付/验收结论：** 最新版引擎与自动断言范围内 UI/UX 验收通过；真实设备性能不属于本阶段的自动通过范围。

### 第六阶段：预览环境验收 — 5 完成 / 0 进行中 / 2 阻塞

| 编号 | 任务                                   | 状态               | 证据/阻塞                                                                                                                                                                                                                                     |
| ---- | -------------------------------------- | ------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 6.1  | 独立预览部署与生产隔离                 | 已完成             | 预览项目 `15class-history-react-preview`，预览 D1 `0f700a1d…`；deployment `cbb62c3c…`，环境 preview，生产项目/配置未动                                                                                                                        |
| 6.2  | 制品来源与逐文件一致性                 | 已完成             | 73/73 文件 SHA-256 与本地扫描产物一致；`index.html`（449 B）与远端逐字节一致；部署 trigger commit `21b9894…`                                                                                                                                  |
| 6.3  | 完整功能/浏览器/多视口自动化回归       | 已完成             | 本地 107×3（mock 合成 API）+ 预览真实隔离 API 烟测 3×4=12/12；旧版 WebKit 768 明暗通过                                                                                                                                                        |
| 6.4  | 预览身份/权限与安全边界                | 已完成             | 游客 401/公开 200；普通用户 403 管理接口、不能写史事、仅本人素材；Chairperson 管理读取 200；临时账户撤销并清理                                                                                                                                |
| 6.5  | 最低真实浏览器/Safari/iOS/真机性能验收 | **被外部依赖阻塞** | 无对应真实设备/浏览器（Playwright WebKit 不等同 Apple Safari）；需要调取/确认环境或书面风险接受                                                                                                                                               |
| 6.6  | 线上 MCP 兼容性验收                    | **被外部依赖阻塞** | 仓库内 66 项契约/权限测试通过；线上 MCP adapter 版本与部署不在本仓库；缺维护人证据                                                                                                                                                            |
| 6.7  | 安全配置整改与发布责任人签收           | 已完成             | 用户 2026-12-17 明确批准后：Worker 与 Pages production/preview 的 `JWT_SECRET` 已轮换为 `secret_text`；CORS 收紧到 `https://history.qingran.vip`；仓库 `worker/wrangler.toml` 移除明文 JWT（commit `4282e92`）；main 保护未启用，留作治理建议 |

**阶段交付/验收结论：** 独立预览、生产调试与安全整改（6.7）均已完成；仅 6.5（真实最低浏览器/Safari/真机）与 6.6（线上 MCP）仍被外部依赖阻塞，故第六阶段不能标为全部正式签收通过，但已不阻塞用户批准的 React 上线。

### 第七阶段：正式切换 — 5 完成 / 0 进行中 / 0 阻塞 / 1 尚未开始

| 编号 | 任务                           | 状态         | 证据/阻塞                                                                                                                                                                                                        |
| ---- | ------------------------------ | ------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 7.1  | 最终审查、发布方案、回滚方案   | 已完成       | 本报告、接管审计、`react-production-cutover-runbook.md`；生产/Worker/D1 只读快照与回滚锚点                                                                                                                       |
| 7.2  | 数据/接口兼容性确认            | 已完成       | 未改 schema/Worker/Pages Functions/API/MCP 契约；66 项集成；旧前端与旧 release 保留并构建通过                                                                                                                    |
| 7.3  | 合并 main 与正式部署的明确批准 | 已完成       | 用户 2026-12-17 明确回复“审批通过…直接上生产”；PR #27 合并为 `279b002…`，生产部署按批准执行                                                                                                                      |
| 7.4  | 正式切换与生产验证             | 已完成       | 生产部署 `0162a167-1d38-43e2-b275-91f53101c3e7`（environment production、branch main、commit `279b002…`）；三域名 React；72/72 非 HTML 资产哈希一致、HTML 仅平台注入差异；公开 API/CORS 核验与三引擎生产烟测通过 |
| 7.5  | 回滚能力验证                   | 已完成       | 实际演练：Cloudflare rollback → 旧部署 `7bff9696…`，`history.qing-ran.cn` 实测旧版（含 `js/core/main.js`）；随后 rollback → `0162a167…`，等待传播后三域名均恢复 React；旧部署 `7bff9696…` 保留                   |
| 7.6  | 旧版资源/旧前端退役            | **尚未开始** | 规则要求稳定运行后另行批准；本次不删 `history/`、旧部署、D1、Worker 或 MCP                                                                                                                                       |

**阶段交付/验收结论：** 已获用户明确批准，**合并 main、生产切换、生产验证与回滚演练完成**；仅 7.6 旧版资源退役尚未开始，需稳定运行后另行批准。

## 逐阶段验收标准对照（本次可验证范围）

| 验收项                     | 标准                                            | 本次证据                                                                                                                                                           | 结论                                     |
| -------------------------- | ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------- |
| WebKit 768 筛选可见性      | 按钮、面板、点击命中均可见                      | 旧版 `tests/ui-matrix.cjs` WebKit 768 light/dark：`detailsOpen=true`、summary 76.66×44、panel 340×478.72、button 154×44、centerHit=button；完整 public flow passed | 通过                                     |
| iframe 重复导航            | 管理/编纂不再嵌套 iframe，真实页内操作          | 源码检索 + 旧 `tests/editorial-workflows.cjs`/`ui-matrix.cjs` 明确断言 iframe count=0；React 无 iframe 管理入口                                                    | 通过（代码与旧版断言）                   |
| 旧组件/时间轴/全屏阅读复用 | React 下具备同等语义与回退                      | 全屏 dialog、版本/关联/注释/时间轴/长文返回；三引擎 107 项；旧端仍可构建                                                                                           | 通过（自动/合成）                        |
| 异步竞态                   | 身份/权限/退出/账号切换不串缓存、不接受迟到回包 | 41 项 React 单测含 session manager 并发场景；三引擎业务失败/切换 E2E                                                                                               | 通过                                     |
| 移动端布局/性能            | 320–1440 无溢出；构建预算；真实设备性能         | 三引擎七宽度响应式矩阵；构建总预算；真实中端设备无                                                                                                                 | 布局/预算通过；实机性能待外部（2.9/6.5） |
| 游客/认证/管理员边界       | 后端拒绝未授权、前端不显示越权数据              | 根集成 66/66；预览实际三身份状态核验；前端 session/UI 用例                                                                                                         | 通过（自动/隔离范围）                    |
| MCP 兼容                   | 原接口/scoped 凭据/调用契约不破坏               | 66 项含 Worker/Pages Functions scoped create/review/publish/update；无线上 adapter                                                                                 | 仓库契约通过；线上验收待外部             |

## 本次新增/修改文件（按提交）

| 提交              | 文件（相对仓库根）                                                                                                                                                                                                                                                                                                             | 目的                                                                    |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------- |
| `e63fc27`         | `frontend/src/components/ui/dialog-trigger.ts`（新增）、`frontend/src/components/ui/dialog.tsx`、`frontend/src/main.tsx`、`frontend/src/features/records/ReadingSections.tsx`、`frontend/tests/formal-public-chapters.spec.ts`、`frontend/tests/archive-home.spec.ts`、`frontend/tests/legacy-shell.spec.ts`                   | 栏目长文返回滚动/焦点、WebKit 原生弹窗焦点归还、跨引擎标题/键盘测试适配 |
| `10c5f23`         | `.gitattributes`（新增）、`.node-version`（新增）、`.github/workflows/{ci,editorial-cross-engine,quality-inspection,quality-manual,quality-release-validation,react-foundation}.yml`、`scripts/ci/typecheck.mjs`                                                                                                               | Node 24.24 对齐、LF 哈希输入、Windows typecheck                         |
| `4f72171`         | `package.json`、`scripts/ci/license-policy.mjs`                                                                                                                                                                                                                                                                                | Windows 本地质量检查可执行、私有本包许可判定                            |
| `4282e92`         | `worker/wrangler.toml`                                                                                                                                                                                                                                                                                                         | 移除仓库明文 JWT（Worker secret 管理）并将 CORS 固定到生产规范来源      |
| `21b9894`         | `frontend/tests/responsive-matrix.spec.ts`（新增）、`tests/ui-matrix.cjs`                                                                                                                                                                                                                                                      | 320–1440 三引擎矩阵；WebKit 768 边界稳定真实点击                        |
| 后续文档/测试提交 | `frontend/scripts/preview-smoke.mjs`（新增）、`docs/qa/react-migration-takeover-audit.md`、`docs/qa/react-migration-stage-acceptance-2026-12-17.md`、`docs/operations/react-production-cutover-runbook.md`、`docs/project-knowledge/react-migration-plan.md`、`react-foundation.md`、`react-migration-security-remediation.md` | 审计、验收、切流/回滚、状态校正、预览烟测工具                           |

## 客观验证记录（可复核）

1. **React 构建（最终代码 HEAD `21b9894`，官方 Node v24.24.0）**：`npm run build` 退出 0；产物 73 文件；`sourceCommit=21b989428f9a7c074e4e7c24df6e0d0353a01b02`；`productionApproval=false`；`candidate_within_limits`；`failures=[]`；总产物 754,530/754,688 B；最大动态路径 191,932/193,536 B。
2. **React 单测**：`41/41`。
3. **React Playwright**：Chromium `107 passed`、Firefox `107 passed`、WebKit `107 passed`（均对同一构建产物，2026-12-17 本地 Windows + Playwright 1.66 固定浏览器；非最低真实发行版）。
4. **根质量**：`test:unit` 47/47；`test:integration` 66/66；`check:js/css/html/format/architecture/feature-parity/license` 全部退出 0（license 549 package instances）；旧版 release 62 文件/0 条记录；`check:public-artifact` 4/4；`check:bundle-budget` 477,854/2,000,000 B；`check:react-bundle-budget` 727,402/754,688 B。
5. **旧版 WebKit 768**：`tests/ui-matrix.cjs` 以 `PLAYWRIGHT_BROWSER=webkit`、`UI_MATRIX_WIDTH=768`、light 与 dark 均通过；输出包含 `public flow passed` 与 `filter diagnostic`。
6. **独立预览**：部署 `cbb62c3c-…` 在 preview 环境成功；`uses_functions=true`、仅预览 D1；73/73 远端文件 SHA-256 与本地扫描产物一致、HTML 逐字节一致；`preview-smoke.mjs` 三引擎×[320,390,768,1440] 全通过并实际渲染“合成正史甲”；临时普通用户/管理员登录与权限核验通过且清理剩余 0。
7. **仍未执行/通过**：托管 Actions/Runner 实际运行、真实最低版本浏览器、Safari/iOS、真实中端设备、线上 MCP 仍未完成；详见阻塞表，不能标为通过。
8. **生产合并与构建**：按用户明确批准，PR #27 于 2026-12-17T04:15:44Z 合并为 `279b00278f2f73e9e1753bdcbb0fb9d88970effc`；在合并 SHA 上以 Node v24.24.0 重建 `frontend/dist`，`sourceCommit=279b002…`、73 文件、总 754,530/754,688 B、`candidate_within_limits`、`failures=[]`。
9. **生产部署**：Cloudflare Pages `15class-history` 成功创建 production 部署 `0162a167-1d38-43e2-b275-91f53101c3e7`（branch main、commit `279b002…`、`uses_functions=true`、环境 production、绑定生产 `DB`），当前 canonical/latest 均为该部署；`history.qing-ran.cn`、`history.qingran.vip`、`15class-history.pages.dev` 实测均返回 React，无旧版 `js/core/main.js`。72/72 非 HTML 文件 SHA-256 与本地制品一致；`index.html` 在 Pages 子域剥离 Cloudflare Pages Analytics 注入后逐字节一致，自定义域另有 Cloudflare 区域注入的 Bot Management 脚本（平台行为）。
10. **生产真实数据烟测**：在规范域 Chromium 320/390/768/1440 四个视口完整通过（真实记录“开篇记”、真实公开 API、筛选/阅读/关联/返回）；生产 Pages 子域 Firefox 390/1440 与 WebKit 390 通过；本地与隔离预览已完成三引擎全量回归。生产公共 API `/api/config/public`、`/api/records?…` 返回 200 JSON，匿名 `/api/auth/me` 为 401 JSON；Pages CORS 仅对 `https://history.qingran.vip` 返回 allow-origin，Worker settings 的 CORS 亦为同一规范来源。
11. **回滚演练**：先调用 Pages rollback 到旧部署 `7bff9696…`，`history.qing-ran.cn` 实测返回旧版 `history/`（含 `js/core/main.js`）；再 rollback 回 `0162a167…`，等待传播后三个生产域名均恢复 React。旧部署 `7bff9696…` 确认仍存在并保留为回滚锚点；演练期间观察到短暂边缘传播延迟，属预期回源/传播而非数据问题。
12. **安全配置整改**：用户明确批准后，Worker 与 Pages main 的 production/preview `JWT_SECRET` 均轮换并以 `secret_text` 存储（上传进程内生成，未写入本报告/日志/仓库）；`CORS_ORIGIN` 在 Worker、Pages production、Pages preview 均收紧为 `https://history.qingran.vip`；仓库 `worker/wrangler.toml`（commit `4282e92`）移除明文 JWT 并固定 CORS。旧仓库值仍在 Git 历史中，但已因轮换失效；禁止回填/恢复旧值。
13. **防旧版覆盖**：合并后 Cloudflare 仍排入了一条 Git 触发的旧构建 production deployment（`81e03c2b…`）和若干 idle preview。已将 Pages source 的 `deployments_enabled=false`、`production_deployments_enabled=false`、`preview_deployment_setting=none`，并删除 idle 的旧 production 构建 `81e03c2b…` 与旧的 `0afbef80…`，以免将来运行旧 `history/` 覆盖 React；旧成功部署 `7bff9696…` 未删除。

## 生产切换后仍需外部处理/后续决定的事项

1. **GitHub Actions / Runner（外部阻塞）**：请管理员恢复账户额度/付款或提供符合隔离要求的正式 runner；随后对 `main@279b002`（或其后继文档提交）补跑正式 workflow。当前 0 runner，没有任何正式托管绿色结果。
2. **最低真实浏览器 / 真机（外部阻塞）**：Chrome/Edge 111、Firefox 128、Safari 16.4/iOS Safari 真实实测及真实中端 Android/iOS 性能仍缺；Playwright WebKit 与本地/生产 Chromium 结果不能替代。需要提供设备环境或由维护人书面接受该缺口。
3. **线上 MCP 维护人确认（外部阻塞）**：仓库内 66 项契约/权限测试通过；线上 adapter 部署版本/权限边界仍需维护人确认，本次没有该外部端点。
4. **main 分支保护**：未启用；建议在单维护人/CI 可用后评估启用 PR/检查保护，本次未将其作为上线前置。
5. **旧版资源退役（尚未开始，需另行批准）**：React 稳定运行且回滚不再依赖旧资源后，才可申请删除 `history/`、旧 release/旧部署、旧 workflow；本次已保留 `history/`、`dist/release`、旧部署 `7bff9696…`、Worker、D1 与 MCP，没有删除旧生产资源。
6. **生产保障**：当前生产部署 `0162a167…` 为 React（commit `279b002…`），Pages Git 自动部署已关闭，后续发布须按手册显式执行已扫描制品上传；Pages 主项目 preview 环境仍绑定生产 D1（`DB=caaf…`）且 preview 已禁用，若将来启用 preview 必须先行隔离该绑定。

**审批与执行记录：** 用户于 2026-12-17 明确回复“审批通过 继续完成未完成任务 直接上生产”，据此执行了合并 PR #27、生产部署、安全整改与回滚演练；本报告仍不把未运行的托管检查、未提供的真实设备或线上 MCP 写成通过。
