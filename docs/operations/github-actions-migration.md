# GitHub Actions CI/CD 迁移与回退手册

本文记录从 CircleCI 迁移到 GitHub Actions 的配置映射、权限边界和切换步骤。迁移变更保留 `.circleci/config.yml` 与 CircleCI 项目设置；在同一 SHA 的双边验收和另行授权前，不改分支保护、不停用 CircleCI、不启用 Cloudflare 自动部署，也不执行发布。

## 核对基线

- 仓库：`qingranawa/15class-history`
- 基线：`origin/main` `7335cccbfbc2fc8feef4ed4adf51f8d716b8467b`
- 分支：`ci/migrate-to-github-actions`
- CircleCI：`.circleci/config.yml` 中 `history-ci`、weekly/monthly、manual、smoke 和 provenance 入口
- Actions：`.github/workflows/ci.yml`、`editorial-cross-engine.yml`、`quality-inspection.yml`、`quality-manual.yml`、`quality-release-validation.yml`、`react-foundation.yml`、`history-candidate-provenance.yml`
- 只核对配置与脚本；没有手动触发或重跑 CircleCI，也没有部署或写入 Cloudflare。

## 触发和入口对照

| 当前入口及触发                                                         | 对应 GitHub Actions                                                                                                                                                       | 保留的行为与验收点                                                                                                                               |
| ---------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| CircleCI `history-ci`：PR、API 请求、main push                         | `ci.yml`：PR 的 opened/reopened/synchronize/ready_for_review/review_requested/converted_to_draft，以及 main push                                                          | 变更范围分类；L0 核心门禁、Gitleaks、前端/后端/依赖 L1；非草稿 PR 的 L2；汇总门禁。范围分类的跳过项由 PR Acceptance 判定，不把失败或取消当成功。 |
| CircleCI workflow lint、core                                           | `ci.yml` 的 `scope`、`l0`                                                                                                                                                 | actionlint；JS、CSS、HTML、变更格式、类型、架构、单测；Pages release 构建、公开制品完整性和大小预算。                                            |
| CircleCI `legacy_frontend`、`react`、`react_budget`                    | `ci.yml` 的 L1/L2 前端；`react-foundation.yml` 的独立基础检查                                                                                                             | 组件、布局、交互、失败状态、无障碍/主题、React 类型/单测/构建及预算；L2 为 Chromium、Firefox、WebKit React E2E。标准托管 Ubuntu，Node 24.24.0。  |
| CircleCI `editorial` matrix                                            | 可复用 `editorial-cross-engine.yml`，由 CI、月度和手动套件调用                                                                                                            | Chromium、Firefox、WebKit 分开运行，`fail-fast: false`，每次只在工作区保留截图和诊断，不上传制品。                                               |
| CircleCI `backend` / `release_checks`                                  | `ci.yml` 的 L1/L2 backend；`quality-release-validation.yml` 的 `local-preflight`；新建的 `pages-production-release.yml` 记录正式 Pages build/verify/Wrangler publish 顺序 | 合成 SQLite 迁移、权限、MCP 契约、备份恢复及查询预算；发布构建、静态制品与 bundle budget；架构写入保护。CI 不注入 D1 或生产凭据。                |
| CircleCI weekly dependencies/links                                     | `quality-inspection.yml` 每周一 06:17 UTC                                                                                                                                 | npm、worker、React 依赖高危审计及 checksum 校验的 lychee 断链扫描。                                                                              |
| CircleCI monthly data/regression/visual/browser/Lighthouse/maintenance | `quality-inspection.yml` 每月 1 日 07:17 UTC                                                                                                                              | 合成数据完整性、全量 Chromium、三引擎编纂/视口、视觉预算、Lighthouse、CodeQL、死代码、许可证与查询预算。                                         |
| CircleCI manual quality parameters                                     | `quality-manual.yml` `workflow_dispatch`                                                                                                                                  | 级别、测试类型、模块、页面、浏览器、视口、主题输入保留；调用现有 `manual-runner.mjs`。                                                           |
| CircleCI release preflight / smoke                                     | `quality-release-validation.yml` `workflow_dispatch`                                                                                                                      | `local-preflight` 仅构建和隔离演练；`read-only-deployment-smoke` 仅 GET。两者均不发布。当前阶段不手动执行线上 smoke。                            |
| Signed candidate provenance                                            | `history-candidate-provenance.yml` 改为手动且默认关闭的阻断入口                                                                                                           | 不再路由到变量指定的自托管 Runner。没有独立验证的可信执行环境前，签名来源诊断不迁移、不构建、不发制品。                                          |

## 作业、依赖和安全设置

- 所有可执行 Actions 作业使用标准 `ubuntu-latest` 托管 Runner。Node 通过固定到 Node `24.24.0` 的 setup-node 设置；React 浏览器测试使用同一个 Node 版本和 Playwright 安装的 Chromium、Firefox、WebKit。
- 外部 Actions 固定完整 commit SHA：checkout `11bd71901bbe5b1630ceea73d27597364c9af683`、setup-node `49933ea5288caeca8642d1e84afbd3f7d6820020`、setup-go `d35c59abb061a4a6fb18e82ac0862c26744d6ab5`、CodeQL `536ab0cf61cdc964bbc218ac93b5274e7c297b2c`。lychee 使用已有固定版本与 SHA-256 校验，不再调用浮动 Action 标签。
- 默认权限为 `contents: read`。CodeQL 维护作业只另加 `security-events: write`。PR 作业不持有发布环境、Cloudflare、生产 API 或 D1 凭据；不使用个人或仓库自托管 Runner。
- `ci.yml` 按 workflow + PR/ref 并发组取消过期运行；矩阵 `fail-fast: false` 并限制并行数。各长任务设置 job 超时，npm 依赖使用 lockfile 缓存。没有跨不受信任 PR 与发布流程共享缓存或凭据。
- Gitleaks 配置和忽略规则保持原样，CI 以 redacted 模式扫描，任务不输出密钥匹配内容。测试使用现有合成夹具/隔离 SQLite 合约，不导入生产凭据或 D1。
- 不上传截图、Playwright trace、发布构建目录、站点内容或原始测试日志为 CircleCI/Actions 制品；CircleCI 的 `store_artifacts` 步骤也已移除。浏览器证据仅留在一次性 Runner 工作区；React L2 重新构建本地预览，不从跨作业 artifact 取包。
- `pages-production-release.yml` 仅手动触发，含硬编码 `false` gate、main 分支条件及 `pages-production` environment。其预检与 Wrangler publish 命令仅为待独立审查的配置；本次未创建 GitHub environment、未设置 armed variable、Cloudflare project variables 或 token。

## 切换前验收记录

状态必须按实际证据填写。配置存在不等于运行成功；本分支本地静态检查通过也不等于 GitHub Actions、CircleCI、定时器、分支保护或 Cloudflare 配置已生效。

| 验收项                                 | 所需证据                                                     | 当前状态                              |
| -------------------------------------- | ------------------------------------------------------------ | ------------------------------------- |
| YAML/actionlint 与表达式               | 对所有 `.github/workflows/*.yml` 运行 actionlint             | 待本地验证                            |
| Node / lockfile / npm 脚本             | Node 24.24.0 下检查根、frontend、worker 三个锁文件和实际脚本 | 待本地验证                            |
| PR / push / draft / 变更范围           | 同一 SHA 上检查真实 workflow run、scope 输出和 PR Acceptance | 待 GitHub run；未作为成功记录         |
| Chromium、Firefox、WebKit 与 React E2E | 三引擎各自成功的真实作业结果                                 | 待 GitHub run；不得由一次手动结果替代 |
| 周/月计划和 workflow_dispatch          | 真实 schedule 事件、输入选项及对应作业结果                   | 待未来运行；本次不手动启动            |
| CodeQL 告警回传与分支保护              | 核实 repository code scanning 和 required check 设置         | 待仓库管理员核对；本变更不改设置      |
| CircleCI 与 Actions 对照               | 相同提交的作业、结束状态和安全制品审查                       | 待迁移窗口；本次不触发 CircleCI       |
| Pages/Worker/Cloudflare 发布           | 独立审批、环境权限、预览、回滚和生产演练                     | 本次明确不执行；需要另行授权          |
| provenance                             | 可复核的 hosted-runner 信任模型和 exact-SHA 签名验证         | 阻断；本变更不提供等效诊断            |

## 受保护分支切换步骤

1. 合并前由维护者确认本 PR 的本地记录和 diff；不要因 workflow 文件存在而修改 required checks。
2. 在获批迁移窗口选择同一个无敏感输出的候选 SHA。先观察现有 CircleCI 与 Actions 的实际结果、失败/跳过原因和运行时间；保留旧检查并确认 GitHub 会回传成功/失败。
3. 验证 PR 新建、更新、转草稿/就绪、main push、周/月 schedule、手动参数和非草稿 L2。审核依赖缓存、工具下载校验、每个 workflow 的权限和制品隐私。
4. 由仓库管理员单独更新分支保护 required checks。旧与新检查重叠运行稳定后，才单独决定是否停用 CircleCI 项目配置或旧入口；本 PR 不代替此授权。
5. 生产发布必须另行审查并删除 Pages workflow 的硬关闭 gate、配置保护环境审查者与所需 secret/vars、完成 Pages/Worker 预览和回滚演练。当前的 release preflight 成功不等于生产部署成功。

## 回退步骤

1. 如 Actions 结果缺失、范围判断错误、误跳过必需门禁或泄露受限内容，先暂停新检查的分支保护切换；不要合并/发布该候选。
2. 通过反向提交恢复迁移前的 `.github/workflows` 文件版本，并保留已收集的无敏感状态记录。恢复前核对 CircleCI 配置与项目仍可用；本 PR 保留其 YAML。
3. 让原有 CircleCI 检查和旧 Actions 重新成为唯一 required checks，验证同一 SHA 的状态回传后，再由管理员修改分支保护。
4. 若只某个可选手动/定时任务失败，停止该入口并恢复原配置，不将 release preflight 或诊断改成生产部署。
5. 不回写历史，不 force-push，不触发 Cloudflare/D1 写操作。若发现敏感数据进入日志或制品，按仓库数据事件流程处理并暂停迁移。

## 已知限制

- 本次只提交配置和手册。GitHub hosted run、CircleCI 同 SHA 对照、required-check 更新、平台 schedule 和 CodeQL 告警写入尚无运行证据。
- provenance 诊断依赖独立信任根、公钥/签名核验和审计过的执行环境；当前 hosted Ubuntu 配置不等于满足该信任模型，所以诊断入口维持阻断。
- 现有测试脚本/规则由其他变更维护；如果脚本没有隔离合成夹具或其输出含班史内容，应先补夹具/脱敏并重新审查，不把其日志/截图上传为 artifact。
