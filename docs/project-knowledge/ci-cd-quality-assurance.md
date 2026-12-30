---
last_updated: 2026-12-12
status: l0-l2-validated-on-ci-quality-infrastructure; default-branch-validation-pending
covers_branch: ci/quality-infrastructure
---

# CI/CD 质量保障与验收规范

2026-12-29 更新：本文件保留原分层治理规范和历史建设记录；第一阶段现行执行规则见下节，当前目录、PR 和验证状态以 main 配置及实际运行证据核验。现行前端及发布预检以 [React Pages 构建](../operations/react-pages-build.md) 为准。

## 2026-12-30 第二阶段：PR 四项门禁（23:19 后现行规则）

PR 和主线推送实际只创建 scope、l0、l1-frontend、pr-acceptance 四项（主线推送不适用 PR Acceptance）。scope 同时运行变更分类与 Gitleaks；l0 运行全部静态/类型/架构/单元检查、静态 Feature Parity，按范围包含完整后端、权限、数据库迁移、MCP 及依赖安全；l1-frontend 在同一固定构建容器中仅安装和严格构建一次，执行既有全部产物扫描、预算及封存准确 SHA 制品。经项目负责人明确调整，PR及主线 CI 不再安装浏览器或反复运行前端浏览器、布局、视觉和高风险跨引擎回归；这些测试与冻结基线、2%阈值保持，完整三浏览器 E2E、八宽视觉及响应式矩阵继续由既有每月巡检和手动验证执行；布局、视觉负向探针移至现有月度视觉巡检（也可手动触发）。PR Acceptance 仅依据实际三个前置 Job 结果，不把未执行的浏览器测试标记为通过。纯文档仅 scope 执行并由 PR Acceptance 记录其他项不适用；适用失败、取消、缺失或跳过一律阻断。主分支签名、严格同步和必需 PR Acceptance 规则保持原状。下方历史 PR / L1 / L2 触发方式仅作追溯，现行配置以本节和实际工作流为准。

## 2026-12-29 第一阶段：CI 无损去重（正式门禁与范围保持）

本节对下面历史工作流说明中涉及重复执行的部分作现行补充；风险分级、文件影响范围、冻结视觉基线、2% 比较门槛、主分支保护与生产发布策略均保持不变。本次不实施风险分级减量和跨运行历史图缓存。仍要求所有适用检查实际成功，未执行、取消、失败、缺失不能视为通过。

| 既有检查/证据                                                                    | 第一阶段执行位置                                  | 范围和验收                                                                                                                                                                                                                                       |
| -------------------------------------------------------------------------------- | ------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| L0 lint、格式、类型、架构、核心单测及工作流反向测试                              | `L0 core quality`                                 | 原命令、原代码范围不变。                                                                                                                                                                                                                         |
| L0 release 严格构建、Pages 产物、隐私检查、两套预算；L1/L2 重复构建              | `Strict React release artifact`                   | 固定 Trixie 镜像、Node 24.24.0，每个适用 workflow run 仅一次候选严格构建。旧 L0 的完整 release/预算命令在这里执行；新增制品交接结果是原 L0 构建的强制替代。                                                                                      |
| 独立 React foundation 单测、宿主 Chromium 完整 E2E + 原 L1 组件4项               | L0 单测；`L1 component states and content stress` | 原宿主 Chromium 全 E2E 一次，实际完整测试包含 `foundation-components`、`select-interactions`、`local-comments-scope`、`public-insights` 原组件测试。组件 Job 仍直接为 PR Acceptance 必需；Foundation 保留手动诊断，不再独立由 PR/push 重复触发。 |
| L1 固定容器四宽深浅 layout、像素比较、完整 Chromium E2E                          | `L1 frontend regression`                          | 同一次 `test:layout` 包含几何和像素两类断言、相关页 320/390/768/1440×light/dark；移除后面相同范围的第二次纯像素比较。仍独立运行几何注入负控和 CSS 像素负控，保留失败截图和实际差异。                                                             |
| L2 固定容器完整三引擎 E2E、八宽全视觉                                            | `L2 full frontend acceptance`                     | L1 已完成同镜像、同 owned HOME、同 SHA Chromium 完整 E2E；L2 继续完整 Firefox/WebKit E2E，并逐一启动三个引擎。八宽×双主题全视觉仍实际运行（包含四宽重叠；暂不做跨 Job 场景证据复用，以免改变环境/截图覆盖），Feature Parity 和产物检查保留。     |
| L2 独立宿主编纂/响应式矩阵                                                       | `L2 cross-browser and responsive matrix`          | 原 Chromium/Firefox/WebKit 三引擎、六宽含375/430、深浅两主题、宿主渲染环境和布局/像素均不变；不把宿主渲染当固定容器渲染等价。主 CI 复用边界内同一制品。定期和手动复用仍可独立构建。                                                              |
| L1 backend 完整 API、权限、数据库迁移、MCP、性能查询；旧 L2 backend 重复性能查询 | `L1 backend and data regression`                  | 原完整命令 `npm run test:integration && node --test tests/performance-query.test.mjs` 不减；正式 PR 的逻辑 `l2-backend` 仍适用，Acceptance 明确注明 `reusedFrom: l1-backend` 并继承实际同次结果。                                                |
| Secret、依赖审查、签名、PR Acceptance                                            | 原工作流和规则集                                  | 保持原触发条件与失败关闭，签名规则不修改。没有风险分级或质量阈值变更。                                                                                                                                                                           |

制品交接使用当前 Actions run 的独立 `ci-react-build-<run_id>` 制品，不允许消费者自行重新构建或从其它运行读取。生产者验证 release 目录和原 React 制品字节一致、严格预算通过，然后生成 manifest（精确 checkout commit、tree、run ID、两个锁文件 SHA-256、Node 版本、固定构建镜像、所有制品文件长度和内容哈希）并上传含隐藏 Vite manifest 的制品。消费者重新核验 checkout、锁文件和运行身份，拒绝缺失/额外/篡改/符号链接、非当前来源、错误审批状态或已有目标制品；消费时再次确认复制后字节一致。此证明是同一 CI run 内构建来源和完整性约束，不冒充用户签名、独立科学验收、生产审批或跨运行可信缓存。

依赖顺序：scope 后 L0、严格制品、Secret Scan、后端与依赖检查并行；制品成功后宿主组件完整 E2E 和固定容器 L1 前端独立并行，两者均由 Acceptance 直接要求；L2 固定容器及宿主矩阵仍等待 L1 固定容器前端成功。review_requested 未改变源码，不再重跑 CI；open/reopen/synchronize/ready_for_review/converted_to_draft 与 main push 原样保留。新提交及正式 PR 均不能复用其他 SHA 结果。历史冻结基线每次仍从对应 Git 归档真实重建；只去除 L1 同轮重复视觉调用，不引入跨运行截图缓存或更新已冻结基线。

阶段一实际节省量须等真实 CI 比对后记录。旧工作流理论存在 7 次候选构建、最多 43 次历史基线构建；当前候选制品每个 run 只构建一次。已保留的历史归档重构与同环境完整视觉复验属于阶段二/三待审范围。上述设计并不保证原先像素超限的产品通过，不隐藏任何真实失败。

## 1. 目的和适用范围

本规范规定 `qingranawa/15class-history` 的代码检查、前端回归、Workers / Pages Functions / D1 验证、发布前检查和定时巡检。目标是尽早发现界面、业务流程、权限、数据及产物问题，同时按变更影响运行测试，避免无关矩阵重复消耗。

当前主线已合并全量 React 迁移（PR #44，`4b93753`）。唯一前端为 `frontend/`；检查入口见根 package.json，旧状态名仅用于兼容。L0/L1/L2 的范围判断、React 类型、单测、构建、制品扫描、真实性能预算与三浏览器检查按实际配置执行。后端及隔离 D1 测试保留。当前页面以 React 测试结果验收；上线状态另以线上证据确认。

本规范适用于 PR、默认分支变更、批准后的手动发布验证及默认分支定时巡检。它不授权合并、设置 Rulesets、发布、生产迁移或生产数据库写入。

## 2. 历史建设状态和外部限制

本节记录 2026-12-12 的建设阶段。当前 PR、Rulesets、远端 CI、工作流及线上状态以实际配置和运行结果核验。

| 能力                        | 当前实现                                                                                             | 验证/启用状态                                                                                                                     |
| --------------------------- | ---------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| L0、L1 及 PR Acceptance     | `.github/workflows/ci.yml`、变更范围分类和统一状态解析                                               | PR #20 run #46 on commit b224da8 passed Actionlint, L0/L1/L2, Chromium/Firefox/WebKit, and PR Acceptance; merge gate remains off. |
| 手动 L0—L5                  | `.github/workflows/quality-manual.yml`                                                               | 已实现；该工作流必须先存在于默认分支才能从 GitHub UI/API 手动启动                                                                 |
| L3 本地预发布及只读在线烟测 | `.github/workflows/quality-release-validation.yml`                                                   | 本地构建、迁移回放及合成备份已实现；在线验证仅发送 GET，不会部署或写入                                                            |
| L4 每周/月巡检              | `.github/workflows/quality-inspection.yml`                                                           | 工作流已实现；GitHub 只在默认分支调度 schedule，本分支无法证明定时事件已经实际运行                                                |
| React bundle budget         | `scripts/ci/react-bundle-budget.mjs`、`tests/react-bundle-budget.test.mjs`                           | 检查器和缺陷边界单测已验证；当前 `frontend/` 不存在，React 项目级产物检查待迁移分支接入验证                                       |
| 合并门禁                    | 未配置 Rulesets 或必需状态检查                                                                       | 待 PR 独立验收和用户批准；当前未启用                                                                                              |
| 生产发布/备份/迁移          | 没有生产部署或数据库写入 Job                                                                         | 未启用；本分支不会运行这些操作                                                                                                    |
| Pages/Worker 版本一致性     | 在线烟测要求 Pages `/VERSION.txt` 与 Worker `GET /api/health` 均报告预期版本                         | 当前应用尚未提供该版本契约；接入前在线版本校验会失败，不能称为已验证                                                              |
| MCP 可用性                  | `tests/api-plugin-auth.test.mjs` 覆盖合成数据库中的凭证、scope、过期、撤销和写操作                   | 仓库未提供独立 MCP HTTP 服务地址或 health/tool-list 端点；连接器端到端可用性待 MCP 服务负责人提供接口及凭据                       |
| 生产备份恢复                | `tests/backup-recovery.test.mjs` 对合成 SQLite 数据执行备份、恢复、完整性及关联校验                  | 生产备份身份、保留策略和恢复目标未提供；合成演练不等同生产恢复                                                                    |
| CodeQL                      | 默认分支月度巡检                                                                                     | 私有仓库能否上传 code scanning 结果取决于 GitHub Advanced Security 权限；需在合并后确认一次平台运行                               |
| React foundation 先行风险   | 未合并 PR #19 的 CI 已报告 WebKit 768px 筛选面板不可见；Firefox 375px 深色一次导航超时，定向重跑通过 | 属于迁移分支待复核问题；本规范只在 `frontend/` 可用时接入测试，不改 React 业务样式                                                |

GitHub `pull_request` 事件已在本仓库 PR #20 实际运行分支版 `CI`：run #46（commit `b224da8`）通过 Actionlint、L0、L1、L2 Chromium/Firefox/WebKit 和 PR Acceptance。此结果不表示已启用正式合并门禁；本 PR 未设置 Rulesets。`workflow_dispatch` 和 `schedule` 需要工作流进入默认分支才能从 GitHub 启动或定时触发，因此 L3/L5 手动入口和 L4 定时事件须在批准合并后按第 17 节验证。

## 3. 工作流和 Job 组织

| Workflow                       | 触发                                                                                               | 职责                                                                                | 权限与副作用                                                          |
| ------------------------------ | -------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| `CI`                           | `push` 到 `main`；PR `opened`、`reopened`、`synchronize`、`ready_for_review`、`converted_to_draft` | Change scope、L0、适用的 L1/L2、PR Acceptance                                       | `contents: read`；仅使用合成数据；无 deploy、远程 D1 命令或生产写请求 |
| `Editorial browser engines`    | `workflow_call`                                                                                    | Chromium、Firefox、WebKit 的编纂流程与 UI 响应式/主题矩阵；可传 browser/width/theme | 由 CI、L4 或手动流程复用，减少重复定义                                |
| `Quality Manual Validation`    | `workflow_dispatch`                                                                                | 选择等级、测试类型、模块、页面、浏览器、视口和主题                                  | 本地/合成数据；无生产部署输入                                         |
| `Quality Release Validation`   | `workflow_dispatch`                                                                                | 本地生产构建、产物扫描、迁移与备份演练；可选在线 GET 烟测                           | 在线部分只访问用户填写的 Pages 和 Worker URL；需要版本字段才通过      |
| `Quality Scheduled Inspection` | 每周一 06:17 UTC、每月 1 日 07:17 UTC；也可手动选择巡检套件                                        | 周期独立依赖检查，月度全回归、浏览器、视觉、安全、性能、许可证和恢复演练            | 仅默认分支自动调度；本地/合成验证；无生产写入                         |

L1 的组件状态与内容压力测试在独立的 `l1-component-states`（`ubuntu-latest`）Job 运行；该套件验证空数据、单条数据、超长集合、图表交互和 PNG 下载，不比较像素。依赖固定字体的截图基线检查继续在固定 Trixie 容器执行。 失败时会输出数据集计数及断言栈，并将页面截图和 Playwright trace 保存为保留 14 天的证据 artifact。阶段一后 `l1-frontend` 与宿主组件 Job 在严格制品成功后并行，PR Acceptance 直接要求两者均成功；组件失败、取消、缺失或跳过均不能放行，不增加重复执行。验收依据 scope Job 返回的路径列表复算必要检查，路径列表缺失、计划标志不一致均失败关闭；`docs/qa/` 的 Markdown 验收材料与其它质量数据同样纳入现有全量适用门禁，不误判为普通文档。

主 CI 不配置顶层 `paths` 过滤，避免 GitHub 永久等待一个从未创建的必需检查；纯文档变更由 scope Job 判断后跳过不适用代码套件。当前项目没有自动部署 Workflow，因此不使用 `workflow_run` 作为发布后门槛；加入真实部署流水线时，应在不触发此分支生产写入的前提下单独评估关联方式。所有 PR 都创建 Change scope 和 PR Acceptance；只跳过有明确“不适用”证明的代码套件。Workflow 内使用 `if` 和 `needs` 表达 Job 依赖，复用的浏览器流程使用 `workflow_call`。PR concurrency group 使用 PR number 并取消过期运行。失败日志、截图和矩阵证据保留 14 天；月度报告保留 30 天。

### PR 执行流程

```mermaid
flowchart TD
  A[PR 创建、更新或转为正式审查] --> B[Change scope: 直接与间接影响]
  B --> C{仅文档?}
  C -- 是 --> G[Secret Scan 运行；代码检查标为不适用]
  C -- 否 --> D[L0: 静态、格式、类型、构建、单测、产物、密钥]
  D --> E{前端影响?}
  E -- 是 --> F[L1 前端: 组件、布局、交互、主题]
  E -- 否 --> H{后端影响?}
  F --> H
  H -- 是 --> I[L1 后端: API、权限、迁移、数据、MCP]
  H -- 否 --> J{正式 PR 且非草稿?}
  I --> J
  J -- 是 --> K[L2: 全量 E2E、浏览器矩阵、性能/集成验收]
  J -- 否 --> G
  K --> G
  G --> L{适用项均成功?}
  L -- 否 --> M[保留失败状态与证据，修复后更新提交重验]
  L -- 是 --> N[供独立审查；合并仍由维护者批准]
```

### PR 触发矩阵

| 事件                                     | Change scope        | L0                                   | L1           | L2                             | PR Acceptance            |
| ---------------------------------------- | ------------------- | ------------------------------------ | ------------ | ------------------------------ | ------------------------ |
| PR `opened` / `reopened` / `synchronize` | 必跑                | 有代码变更则必跑                     | 按影响模块   | 非草稿 PR 按影响模块；草稿不跑 | 每个 PR 必跑             |
| `ready_for_review`                       | 必跑                | 若代码变化则按当前 head 执行         | 按影响模块   | 按影响及风险执行               | 每个 PR 必跑             |
| `converted_to_draft`                     | 必跑                | 有代码时保留基础验证                 | 按影响模块   | 不适用                         | 每个 PR 必跑             |
| 纯文档 PR                                | 必跑                | Secret Scan 运行；其他代码检查不适用 | 不适用       | 不适用                         | 代码检查标为 N/A         |
| push `main`                              | 必跑                | 有代码则运行                         | 按提交变化   | 不适用                         | 不创建 PR Acceptance     |
| workflow 内部复用                        | 由调用方 scope 决定 | 由调用方负责                         | 由调用方负责 | Cross-browser workflow         | 结果返回调用方 Job graph |

## 4. L0—L5 分级

| 级别             | 执行时机                                         | 主要内容                                                                                                                                    | 失败处理/验收                                                                          |
| ---------------- | ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| L0 基础检查      | 每个 PR 和 main push                             | 有代码变更时执行 Lint、Format Check、Type Check、Build、Core Unit Tests、Architecture Check、Artifact Integrity；所有 PR 均执行 Secret Scan | 任一适用检查失败即阻塞；纯文档只把代码检查标为不适用                                   |
| L1 变更专项      | 依据变更和依赖图                                 | 前端组件/布局/交互/可访问性 smoke；后端业务、API、权限、D1、MCP 套件；依赖审查                                                              | 直接依赖变更扩展到消费者；未知路径扩大为前后端和基础设施                               |
| L2 正式 PR 验收  | 正式 PR 创建、从草稿转正式、同步新提交、请求审查 | Full E2E、浏览器/响应式/主题矩阵、视觉回归、Feature Parity、权限矩阵、完整集成/迁移、性能预算                                               | 所有适用 Job 成功才由 PR Acceptance 输出通过；取消、失败、必需 Job skip 均为失败       |
| L3 发布/部署验证 | 明确手动触发，或将来受保护的发布工作流           | Release Build、Artifact Security、Migration Rehearsal、Backup/Restore Rehearsal、Smoke/API/Health/Version                                   | 现行实现为本地预检和可选 GET-only 在线验证；生产部署、备份、迁移执行仍需批准的运维环境 |
| L4 定时巡检      | 每周/每月；独立依赖变化可触发周检                | 全回归、三浏览器矩阵、视觉、数据完整性、依赖安全、链接、Lighthouse、后端查询、CodeQL、死代码、许可证、恢复演练                              | 外部服务波动记录真实失败；不以 `continue-on-error` 隐藏。平台许可缺失单独标为阻塞      |
| L5 手动专项      | workflow_dispatch                                | 按需选择 test type/level/module/page/browser/viewport/theme                                                                                 | 所选矩阵必须完整执行；不得自动部署；默认 Chromium、全页及全部视口可以由调用者收窄      |

## 5. 变更范围与风险分类

`scripts/ci/quality-scope.mjs` 对 PR base 与 head 做三点 diff，使用仓库路径类别、锁文件和公共模块映射推导测试范围。

| 路径/影响                                                   | 直接分类                    | 间接扩展与风险                                                                          |
| ----------------------------------------------------------- | --------------------------- | --------------------------------------------------------------------------------------- |
| `frontend/**`（旧 `history/**` 变更也触发检查）             | 前端                        | 组件、页面、样式、浏览器、React TypeScript/build；旧业务前端已退出                      |
| `worker/**`、`functions/**`                                 | 后端                        | Worker 与 Pages Functions 同契约集成；改共享路由/工具扩展后端范围                       |
| `worker/schema.sql`、`worker/migration*.sql`、迁移 SQL      | 数据库 + 后端，高风险       | 迁移回放、实体关系、版本/审计一致性、API 集成；L2 完整后端验收                          |
| auth、permission、role、middleware、credential、roster 路径 | 权限，高风险                | 角色矩阵、身份/访问等级、本人/他人和管理员边界、审计完整性                              |
| MCP/plugin credential 路径                                  | MCP + 后端，高风险          | scope、过期、撤销、幂等及工具/API 契约；依赖 MCP 接口的消费者                           |
| `package.json`、lockfile、工具链                            | 依赖 + 前后端，高风险       | npm audit、依赖许可、格式/构建；审查 React 独立 lockfile                                |
| `.github/**`、`scripts/**`、`tests/**`、根级配置            | CI/共享基础设施             | 前后端扩展；Action、范围分析和门禁逻辑自身的反向测试                                    |
| `docs/**` 和纯 Markdown（`docs/qa/**` 机器读取配置除外）    | 文档                        | 只生成 PR Acceptance 并执行 Secret Scan，不启动不相关代码检查；质量预算配置会扩展前后端 |
| 未识别路径或 base 不可用                                    | 全前后端 + 基础设施，高风险 | fail closed：扩大测试，不缩小范围                                                       |

## 6. 测试触发表、适用模块和验收标准

以下名称完整列出本项目的检查类型。现有测试优先复用；“仅待接入”或“外部受限”是清楚的实现状态，不表示功能已运行。

### 前端专项

| 检查                          | 实际覆盖/命令                                                                                            | 触发与风险                            | 通过标准和误报边界                                                                                                     |
| ----------------------------- | -------------------------------------------------------------------------------------------------------- | ------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| Component Tests               | `npm run test:components` 与 `npm run test:unit --prefix frontend`；React 组件、请求状态、交互和公共数据 | React feature 变更；中                | 组件状态、交互和数据断言成功；使用合成数据及独立 lockfile                                                              |
| Layout Integrity              | `npm run test:layout`；React 页面 320/390/768/1440px 与 light/dark；使用合成身份                         | 前端 PR L1；中                        | 报告具体页面、浏览器、尺寸及 tag/id/class/bounds；未授权越界失败                                                       |
| Viewport / Container Overflow | 根 `scrollWidth`、视口内元素几何、可见控件遮挡、React layout probe 与响应式 E2E                          | CSS、页面、组件改动；中               | 页面不横向溢出；仅明确横向 `overflow:auto/scroll` 区域允许内部内容滚动；hidden/clip 不自动豁免                         |
| Unexpected Overlap            | React layout probe 的主要组件矩形和控件覆盖检查；响应式 E2E                                              | 弹窗、筛选器、工作台；中              | 记录相交双方 id/class 与覆盖者；带 `[data-ci-allow-overlap]` 等明确 overlay 选择器的设计覆盖不作为异常                 |
| Text Clipping                 | 组件测试验证完整输入值；长预览断言受控行数、正文完整保留；视觉 diff                                      | 正文、标题、预览、编辑器改动；中      | 编辑态不得丢字；预览的 line clamp/省略号仅限明确设计的预览区域；新截断需加有理由的 selector allowlist 和可访问完整文本 |
| Responsive Layout             | L1 选择视口；L2 320/375/390/430/768/1440px                                                               | 页面/布局组件改动；中，高风险 UI 为高 | 所有选中断点核心控件可见且交互通过；横向滚动容器按其产品设计允许                                                       |
| Interaction Regression        | `npm run test:browser`、`npm run test:components`；会话恢复、路由及交互回归                              | 相应交互/状态改动；中                 | 点击、键盘、关闭/返回、错误和重试断言成功；交互不可见或控制失效失败                                                    |
| Theme Compatibility           | UI/layout matrix `colorScheme=light,dark`                                                                | CSS/theme/token 改动；中              | 两主题颜色/控件状态/焦点断言通过；系统色彩差异不做像素级单点推断                                                       |
| Accessibility                 | UI matrix 焦点可见、键盘行为、4.5:1 文本/语义对比断言、Lighthouse 月检                                   | 交互/文案/主题/组件；中               | 键盘可达、焦点可见、主要文本对比符合断言；完整 Axe/人工屏幕阅读器审查仍需逐页扩充                                      |
| Visual Regression             | `npm run test:visual` 对照冻结 Git 版本的 React 基线制品；页面、视口及 light/dark 由实际矩阵配置选择     | L1 相关页面和 L2/月度全巡检；高       | 改变像素比例超过 2% 失败，上传 baseline/current/diff；更新截图须审阅当前图和 diff 并说明 UI 意图，不能关闭断言         |
| Content Stress                | 0/1/120 项、超长正文、合成历史内容                                                                       | 列表/正文/卡片改动；中                | 空态、单项、长列表、长文、换行/链接/危险 HTML 均满足断言；正文不能被预览省略规则改写                                   |
| Browser Compatibility         | Chromium/Firefox/WebKit Playwright                                                                       | L2 前端；高                           | 三引擎对应 suite 全绿；WebKit 不等于真实 Safari，最低系统版本与实机尚待设备验收                                        |
| Console Error                 | 页面 `pageerror`、组件/UI 脚本的错误监听                                                                 | 前端测试；中                          | 不允许未断言的页面运行错误；测试主动合成的 401/503 和网络 fixture 要明确处理                                           |
| Feature Parity                | `docs/qa/feature-parity-contract.json` + `check:feature-parity` + React 行为证据                         | React 路由/领域迁移；高               | 13 项 React UI 能力及 1 项 API-only 契约均须保留相应证据；历史路径只用于追溯                                           |
| Bundle Size                   | `check:bundle-budget` 与 `check:react-bundle-budget`；预算见 `frontend/performance-budget.json`          | 产物、依赖、页面入口改动；中          | 严格 React 构建及暂存哈希和冻结预算核验；L1 检查 `frontend/dist`，L2 复用同 SHA 产物                                   |

版面扫描只把可见元素、viewport 固定/粘附控件和文档总宽度纳入几何断言。`hidden`、`display:none`、`visibility:hidden`、透明元素及明确横向滚动容器内部内容不按视口越界处理；`overflow:hidden/clip` 不会自动免除检查。当前 `.page-nav` 是设计上的全宽导航，只在 `#mainContent.container` 和 `.info-page-container` 中作为全宽子元素时豁免父容器宽度比较，文档整体仍检查屏幕溢出。正文裁切、控件被遮挡和主要布局组件重叠都会报告组件定位。文本裁切允许项是 `[data-ci-allow-clip]`、`.is-truncated`、`.editorial-card__preview`、`.result-preview` 和带 `.is-overflowing` 的时间线摘要；设计覆盖允许项通过 `[data-ci-allow-overlap]` 或明确的模态/下拉组件 selector 声明。新增例外须有组件断言和完整替代文本/操作路径；禁止用全局 ignore、扩大阈值或 `continue-on-error` 消除异常。

### 后端专项

| 检查                  | 实际覆盖/命令                                                                  | 触发与风险                        | 验收标准                                                                               |
| --------------------- | ------------------------------------------------------------------------------ | --------------------------------- | -------------------------------------------------------------------------------------- |
| Business Logic        | `api-backend-integration.test.mjs`、`api-plugin-auth.test.mjs`                 | `worker/**`/`functions/**`；中/高 | 班史创建、编辑、审核、发布、撤回及业务规则在 Worker 与 Pages Functions 契约下符合断言  |
| API Contract          | 两套入口的响应体、状态码、headers、失败响应集成测试                            | 路由/共享模块改动；高             | 成功/错误 JSON、revision、ETag/If-Match、Idempotency-Key、未授权状态匹配契约           |
| Integration Tests     | `npm run test:integration`                                                     | 后端/数据库/MCP 路径；中/高       | Worker、Functions 与隔离 D1 完成端到端流程；不连接生产库                               |
| Data Integrity        | D1 schema、版本指针、关系、人物关联、内容/史评、审计记录断言                   | 数据模型/业务写路径；高           | 读写后关联完整、受限数据不越权、失败不部分提交；`PRAGMA integrity_check`/外键回放通过  |
| Authorization Matrix  | `api-auth.test.mjs`、`api-plugin-auth.test.mjs` 角色表和资源访问等级用例       | auth/role/route/roster 改动；高   | 每项允许/拒绝角色及本人/他人、资源等级均有明确预期；权限失败不得执行写 SQL             |
| Database Migration    | `migration-rehearsal.test.mjs`、`roster-management-migration.test.mjs`         | schema/migration/seed 改动；高    | 从受支持旧 schema 在临时 D1 回放；重复执行行为符合迁移脚本语义；外键、索引及数据不丢失 |
| MCP Contract          | plugin credential scope、期限、撤销和 API tool 操作 `api-plugin-auth.test.mjs` | plugin/MCP/auth 变更；高          | 最小权限、幂等、版本冲突与非法 body 被拒；真实 MCP transport 合约需服务端地址接入      |
| State Transition      | record、material、version、topic、biography 状态转换用例                       | FSM 写路径；高                    | 仅允许明示转换；发布/撤回后的可见性和历史版本一致                                      |
| Concurrency           | 并发请求与竞争修订测试                                                         | 乐观锁、计数或关联更新；高        | 同 revision 并行写最多一个成功，其余返回当前 revision 冲突                             |
| Idempotency           | 重复 mutation key、重复创建、重复版本与 audit 断言                             | 创建/重试流程；高                 | 同 actor/key/hash 重放响应不产生二次副作用；key 复用不同 body 被拒                     |
| Transaction Integrity | D1 `batch()` 原子性、失败回滚和关联写回放                                      | 多表写、迁移；高                  | 事务失败时实体、版本默认指针及 audit 不留下半完成状态                                  |
| Audit Integrity       | 每种敏感写动作与 audit log 对照；日志授权查询                                  | 审核、权限、用户、MCP 路由；高    | 成功写操作有操作者/目标/动作；重复请求不重复记账；未授权用户不可读日志                 |
| Error Handling        | 非法 JSON、字段、revision conflict、DB 失败、超时回归                          | 错误处理/外部依赖；中/高          | 正确 4xx/5xx 语义；错误不会泄露 secret/SQL；重试不会抹掉用户输入                       |
| Query Efficiency      | `tests/performance-query.test.mjs` 对代表性高频查询 `EXPLAIN QUERY PLAN`       | 查询、表、索引变化；中            | 史事可见性与投稿者查询使用指定索引；月度报告保留计划变化                               |
| Dependency Review     | `npm audit`、lockfile 分类；月度许可清单                                       | package/lockfile；高              | 高危漏洞使检查失败；未知/不允许许可证使 license policy 失败                            |

集成覆盖重点包括班史编纂、审定、发布与撤回；历史版本、默认版本及冲突；人物/列传关联；史事正文、史评和注释分栏；权限边界；D1 migration 与恢复；MCP scoped credential。更多现有证明可见 `tests/api-backend-integration.test.mjs` 和 `tests/api-plugin-auth.test.mjs`。新关键断言需使用隔离 SQLite 合成数据，并做受控反向验证。

### L2 正式 PR 验收

| 检查                      | 触发范围                                       | 通过标准                                                                                                                                                          |
| ------------------------- | ---------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Full E2E / Feature Parity | 前端或页面契约变化                             | React 浏览、检索、管理交互及 feature contract 全部通过；React typecheck 由 L0、unit/build/bundle budget 由 L1 执行；L2 复用构建并运行 Chromium/Firefox/WebKit E2E |
| Cross-browser Matrix      | 有前端影响的正式 PR                            | Chromium/Firefox/WebKit 各执行编纂工作流与 UI suite；浏览器安装失败视为失败，不视为跳过通过                                                                       |
| Responsive Matrix         | 有前端影响                                     | UI suite 使用 320/375/390/430/768/1440px；L1 轻量布局检查使用 320/390/768/1440px                                                                                  |
| Theme Matrix              | 有前端影响                                     | light/dark 均运行；由 CSS/system palette 产生但被 contract 明确允许的差异不误判                                                                                   |
| Visual Regression Suite   | L1 变更相关页面；L2 正式 PR 全页面；每月全巡检 | L1 相关页 × 320/390/768/1440px，L2/L4 全部 10 个页面 × 320/360/390/430/768/1024/1440/1920px，全部 light/dark；每个矩阵 diff ≤2%，超限上传图片并失败               |
| Permission Matrix         | API、MCP、身份或敏感数据影响                   | 所有适用角色及资源等级正/反向断言通过，拒绝请求无写入                                                                                                             |
| Full Backend Integration  | 后端影响                                       | L1 已在同 SHA、同依赖下运行完整 `npm run test:integration`；L2 复用该证据，不重复跑同一集成集；再执行高频查询计划检查                                             |
| Migration Rehearsal       | 数据模型影响                                   | L1/L2 集成套件在隔离旧 schema 和新 schema 上重放；线上迁移不在 PR Job 运行                                                                                        |
| Performance Budget        | bundle/API/query 影响                          | release 产物预算满足；查询计划使用现有索引；React build 执行其性能预算                                                                                            |
| PR Acceptance             | 每个 PR                                        | 必需检查为 success；失败、取消、缺失、适用项 skip 均失败；只有经范围分析确认的不适用项可标 N/A                                                                    |

### 后台交互回归审查要求

后台新缺陷或交互改动沿用现有 `test:browser`（L1、本次 L2 全浏览器、月度全量回归），不另建重复的浏览器任务。按变更涉及的行为补真实失败和恢复断言：

- 脏表单关闭、取消、切换、刷新及保存：失败不得清除非敏感草稿；仅确认放弃或成功保存才可清除。修订冲突需读取成功才解除锁。
- 操作进行中：同步锁防止提交或刷新重复请求；失效、冲突、过期结果不得覆盖当前页面状态；非成功响应不得显示成功。
- 键盘与状态语义：验证 Tab / Shift+Tab、Escape、焦点恢复、程序化可访问名称、表格滚动及混合选中状态；错误、加载、成功、审核及编辑等非默认状态按实际交互核验。
- 视觉与证据：合成数据、固定浏览器和视口、稳定字体、冻结动画；不因回归测试失败重建未经审议的视觉基线。对默认测试管理预览，Playwright 将失败截图与现有 trace 一同保存在 `frontend/test-results/`，由现有 L1/L2 artifact 机制保留 14 天；显式指定外部 URL 时不新增截图。
- 复审记录注明源 SHA、修复前复现、修复后正反向结果、实际浏览器、预设跳过及阻塞。自动语义测试和截图不能代替人工屏幕阅读器验证或 WCAG 全面认证；生产独立采用安全的只读证据，不使用真实业务资料或账号作测试。

## 7. L0 检查细则

- **Lint:** ESLint、Stylelint、HTML Validate 使用锁定依赖。
- **Format Check:** Prettier 检查 PR base/head 间所有变更的受支持源文件；不重排未改文件。
- **Type Check:** L0 先按独立 lockfile 安装 React 前端依赖，再调用 `npm run check:type`（执行前端 TypeScript 检查）；缺少 React 项目文件、lockfile 或脚本即失败。
- **Build:** `npm run build:pages:release` 执行严格 React 构建并逐文件暂存同一已验证产物；L1 构建并上传预算检查后的 `frontend/dist`，L2 在相同 SHA 下载复用。CI 不调用 Wrangler deploy 或 Pages 发布。
- **Core Unit Tests:** Node test runner 下的单元、静态链接、管理工具、图数据、变更范围/PR Acceptance 反向用例及 feature parity 清单。
- **Architecture Check:** 确认无 PR path filter、PR Acceptance 存在、权限只读、取消旧 run 开启，且所有 quality Workflow 不含 deploy 或远程 D1 执行。
- **Artifact Integrity:** release profile 静态数据清空；禁止敏感扩展名/文件名和符号链接；生成 SHA-256 build manifest；脚本二次扫描；运行产物体积预算。
- **Secret Scan:** 固定版本 Gitleaks 扫描 PR/base 与 head 的 Git patch；检测失败即失败，不输出 secret 明文。

## 8. L1 和 L2 的组件/页面异常排除规则

布局异常必须记录页面、引擎、视口、主题、组件标识及边界。当前 `layout-integrity.cjs` 避免把内部设计滚动容器中的元素当作页面溢出。`ui-matrix.cjs` 对筛选面板、侧栏、主题、模态遮罩与正文预览做面向组件的几何/交互断言。文本省略只允许在明确标为 preview 的摘要区；编辑器、史事正文和列传正文必须保留完整输入。新增有意裁切/覆盖需在组件测试中写出 selector、原因和完整替代文本/可操作路径。

浏览器 Console 检查错误为失败；测试 fixture 制造 401/503 但经应用预期处理的响应不作为错误。控制台截图/矩阵 artifacts 保存 14 天，命令失败不得只留下退出码而丢失组件定位。

## 9. L3 发布前后验证及生产安全

`quality-release-validation.yml` 的 `local-preflight` 执行生产模式静态构建、公开产物扫描、体积预算、migration rehearsal、合成 D1 备份恢复、MCP credential 合约和生产写操作配置保护。

可选 `read-only-deployment-smoke` 对用户填写的 Pages URL 执行 GET `/`、`/VERSION.txt`，对 Worker URL 执行 GET `/api/health`；检查 HTTP、JSON health 和指定版本一致。它不包含 deploy 凭据、`wrangler deploy`、`wrangler d1 execute`、POST/PUT/DELETE 或密钥。当前 Pages 未发布 `VERSION.txt`，Worker health 未返回 version，所以版本一致性实际运行会阻塞；需要单独在版本/部署合同 PR 中增加受审阅的版本暴露后才可通过。

| L3 检查                                                                    | 当前状态                                                                                                                  |
| -------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| Production Build / Artifact Security                                       | 本地 release profile 可执行，已包含 bundle、文件名、链接/符号链接和 hash 检查                                             |
| Deployment Validation / Smoke Tests / API Availability / Production Health | GET-only 脚本已实现；未对 staging/production URL 运行                                                                     |
| Version Consistency                                                        | 失败即阻塞的验证已实现；当前服务无版本字段，因此待外部部署合同变更                                                        |
| Database Backup / Migration Execution                                      | 只在隔离 SQLite 回放和恢复；生产备份/迁移没有实现或执行，需要 Cloudflare 备份策略、受保护环境、操作者审批和可恢复演练证据 |
| MCP Availability                                                           | 合成 API credential integration 已验证；无独立 MCP transport endpoint，待 MCP 服务所有者提供健康和 tool contract 接口     |

正式发布流程仍须在受保护环境中先备份并校验恢复点，再审批迁移、先部署兼容 Worker、验证 API/MCP、部署静态 Pages、校验版本和 smoke；出现健康/版本异常立即停止后续步骤并回滚版本或恢复备份。该表描述后续运维顺序，不表示当前仓库已自动部署。

## 10. L4 定时巡检表

| 检查                      | 频率      | 触发与覆盖                                                                                     | 资源/状态                                           |
| ------------------------- | --------- | ---------------------------------------------------------------------------------------------- | --------------------------------------------------- |
| Dependency Security       | 每周一    | root、Worker 和存在时的 React lockfile `npm audit`；依赖变化独立于代码                         | 小；漏洞随周检发现                                  |
| Broken Links              | 每周一    | lychee 扫描文档和静态页面外链                                                                  | 中；保留 HTTP 失败，不把 403/429 伪装成成功         |
| Data Integrity Audit      | 每月 1 日 | migration rehearsal、API integration、合成 D1 backup/foreign key/integrity                     | 中；无生产库访问                                    |
| Full Regression           | 每月 1 日 | 静态检查、format、unit、release artifact、Chromium E2E                                         | 中高；依赖变化之外降低重复频率                      |
| Full Browser Matrix       | 每月 1 日 | 三引擎 + 响应式/主题矩阵                                                                       | 高；只月度运行全矩阵                                |
| Full Visual Regression    | 每月 1 日 | 全部 10 个页面 × 8 宽度 × light/dark 对照已审阅并提交的 PNG 基线                               | 高；失败上传 baseline/current/diff artifact         |
| Lighthouse CI             | 每月 1 日 | 首页和指南页 mobile budget: perf≥0.60、a11y/best-practices/SEO≥0.80                            | 中高；预算必须通过历史数据复核调整                  |
| Backend Performance       | 每月 1 日 | 高频列表查询 EXPLAIN index plan                                                                | 低；新查询/索引变化时 PR 更早执行                   |
| CodeQL / SAST             | 每月 1 日 | CodeQL Action v4 扫描 JavaScript/TypeScript、security-extended + quality queries               | 中；私有仓库 GHAS 权限待确认                        |
| Dead Code Detection       | 每月 1 日 | Knip 扫描静态页面、Worker、Functions、scripts 和 tests                                         | 中；动态脚本引用纳入 config，新增误报需解释而非隐藏 |
| License Compliance        | 每月 1 日 | root/Worker/(存在时) React 全依赖 SPDX allowlist 和清单                                        | 低中；未知和未批准许可证失败                        |
| Backup Recovery Rehearsal | 每月 1 日 | 同月度数据完整性 Job 中的合成 D1 SQLite backup、restore、integrity、foreign key、版本/审计关系 | 中；不得读取生产备份                                |

周任务面向独立变化的依赖与外链；月任务执行数据完整性、恢复演练及高成本全浏览器/视觉/Lighthouse/SAST。周检与月检使用独立并发组，月度运行不会取消周度运行。schedule 只在默认分支实际启用；本 PR 不会从建设分支启动定时任务，也不会碰生产资源。

## 11. L5 手动专项检查

`Quality Manual Validation` 输入：

| 输入              | 可选范围                                                                                | 效果                                                                                                 |
| ----------------- | --------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| level / test type | L0—L5；related/unit/integration/browser/layout/visual/full/migration/permission/MCP     | 选择级别并选测试族                                                                                   |
| module            | all/frontend/backend/records/editorial/authorization/migrations/MCP                     | 缩小后端/前端测试范围                                                                                |
| pages             | home/login/account/submit/admin/editorial/guide/contribute/joinus/disclaimer 或逗号列表 | 限定页面布局测试；选择 all 扫描全部页面                                                              |
| browser           | Chromium/Firefox/WebKit/all                                                             | 安装并仅运行所选浏览器；all 为三引擎                                                                 |
| viewport          | all/mobile/tablet/desktop/custom                                                        | 预设包含小屏、历史断点、常见平板/桌面                                                                |
| custom viewports  | `390x844,1280x800` 形式                                                                 | 布局和 UI matrix 使用选定宽高；视觉对比只使用已有 900px 高审阅基线，缺少基线时会在测试开始前明确报错 |
| theme             | light/dark/all                                                                          | UI suite 与布局 smoke 使用所选色彩方案                                                               |

所有模式只运行本地静态页和合成 fixture。手动执行 L3 使用 Release Validation workflow；不提供部署目标或生产写入选项。正式默认分支中启用后，workflow_dispatch 触发运行会保留日志、截图/trace 和模块、视口、主题选择。

视觉截图使用固定 Chromium 引擎和仓库内 PNG 基线，以免跨引擎字体与栅格差异伪装为页面回归。L1/L2 基线比较、月度视觉巡检和手动专项 Job 固定运行于镜像 `node:24.15.0-trixie-slim@sha256:291be77873bc04731968cacf82f0fcef17cee8cf200c6b6951e2bcab41560eb7`；避免 Ubuntu runner 的系统字体渲染栈变化造成误报。容器在 checkout 前安装 Git、curl 和 Python 3；视觉截图 Job 运行 `scripts/ci/install-test-browser-runtime.sh`，确保 curl/Python 可用并调用 `scripts/ci/install-test-fonts.sh`。组件状态 Job 在 Ubuntu runner 上运行，其验收不依赖像素字体版本。字体脚本固定 `fonts-noto-cjk` 上游版本 `1:20240730+repack1-1` 和 `fonts-dejavu-core` 上游版本 `2.37-8`，接受已核对的 Ubuntu `build1` 打包修订，并检查 Noto Sans/Serif CJK SC 与 DejaVu Sans Mono 回退字体。镜像或字体版本更换须先在该固定环境中核验截图差异，再提交审阅过的基线。手动选择 visual suite 时，所选浏览器、`WIDTHxHEIGHT` 视口和主题会先运行布局检查；截图比较使用所选宽度对应的仓库基线，截图高度固定 900px。自定义宽高由布局扫描按原始数值执行。

## 12. PR Acceptance、失败和证据复用

`scripts/ci/pr-acceptance.mjs` 对 `needs` 结果与范围计划逐一判定。状态归类为 `passed`、`failed`、`cancelled`、`skipped`、`missing`、`not-applicable`；适用项只有 `passed` 才成功。被依赖的 Job 失败导致后续 L2 skip 时，Acceptance 仍失败。纯文档通过 scope 证明所有代码 suite 不适用；不能以 GitHub 条件 skip 代替该判断。

同一 SHA、lockfile、配置与测试范围下，L2 backend 复用 L1 的完整 integration/migration 成功证据，不重复执行；L2 增加查询计划断言。新提交会取消旧 PR run，新的 run 对新 SHA 重算。React `frontend/` 仍是单独 npm project，使用自己的 lockfile 和 cache key；不会将 root 与 frontend 依赖混合。

失败后先保留日志/artifact、截图、具体 component bounds、API status/body/revision 和测试断言；根据首个失败根因修改最小范围，再运行失败项及受影响的依赖套件。未受影响且证据键一致的通过结果可复用；失败后不可通过加长无依据 timeout、放宽 matcher、`continue-on-error`、删除断言或把必需项改成 skip 修复。若为外部浏览器/权限/网络阻塞，记录实际阻塞、尝试和仍未覆盖的项。

新增测试应对至少一个关键断言做受控缺陷反向验证，例如临时错置视口边界、破坏 API JSON shape、越权角色、非法状态转换、关联 ID、史事正文/史评、重复幂等键或 MCP scope。注入仅在隔离测试临时目录/内存数据库执行，不能提交污染，不访问生产数据；测试须证明失败后恢复并通过。变更范围分类和 Acceptance 已用反向单测覆盖文档跳过、权限/MCP/锁文件扩展、未知路径 fail closed 以及 skip/failure/cancelled 的处理。

## 13. 新增、调整、废止和异常

- 新 API/页面需增加 success、error、empty、long content、loading、disabled 与权限适用状态的断言，并在 scope classifier 和 Feature Parity contract 更新模块映射。
- 视觉基线通过 `npm run test:visual:update` 显式重生成。提交时须同时检查对应 `current`/`diff` 图、写明设计变更原因，并让 PR 审阅者核对；不得只因更新后测试变绿就接受截图。视觉预算、bundle budget、Lighthouse 阈值或浏览器/视口矩阵调整须附基线、回归截图/trace、性能分布和适用产品断点说明；不可为单个失败临时放宽。
- 测试废止需在相同 PR 移除调用、说明覆盖转移，并保留历史缺陷和替代断言；不得因 flaky 删除。Flaky 需先缩小到明确竞态/浏览器差异并保留 deterministic 验证。
- 外部环境、GHAS、staging、真实 Safari/设备、备份身份、MCP endpoint 缺失时，将相关检查标为 blocked/unverified，记录负责人和恢复条件。没有自动“忽略失败”豁免。
- 紧急例外由 PR 明确说明范围、风险、补验日期与维护者批准；不能设置永久性 skip。生产紧急发布仍遵循受保护环境和备份回滚流程。

## 14. 启用、升级与回滚

当前 PR 合并后，先在默认分支手动观察 L0/L1/L2 和一次手动 Release Preflight；检查 schedule 事件在下一个窗口是否被创建。CodeQL 因私有仓库权限、Pages/Worker version contract、生产备份/迁移和 MCP health endpoint 分开确认。维护者审查实际结果后，才另行把 `PR Acceptance` 设置为 Rulesets 的必需状态并启用部署环境所需保护；这项设置不包含在本 PR。

升级 Node、Playwright、浏览器引擎、Gitleaks、CodeQL、Lighthouse 或 Actions 时在依赖 PR 锁版本并运行受影响矩阵。出现工作流平台级回归，可由维护者在 Rulesets 禁止自动合并后临时移除必需状态或回退 workflow 版本；任何回滚都须保留问题链接及补验计划。不得因 CI 故障直接合并或关闭安全检查。
