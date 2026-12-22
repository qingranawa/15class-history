# 原生 CircleCI 迁移与切换清单

**当前前端口径**：历史状态名 `legacy-components` / `legacy-frontend` 仍保留，内容改为 React 对应检查。旧版入口、CDN 测试夹具和静态站制品不再执行；React 冻结主包/路由/资源预算、全树扫描、视口与主题回归、单独的权限和备份验收仍保留。下方原迁移记录用于解释历史配置，不是改变 CI 平台或分支保护的授权。

本清单对应草稿 PR #33。旧 GitHub Actions、分支保护和生产环境保持原状。
配置存在不代表检查已经通过。切换前须逐项核对实际运行、制品和 GitHub 状态。

## 工作流对照

| 原工作流及触发                                         | 原作业                                           | 原生替代与验收条件                                                                                                                                     |
| ------------------------------------------------------ | ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `ci.yml`，主分支推送及 PR                              | scope、L0、secret-scan                           | `history-ci` 的范围分析、core、workflow_lint、secret_scan。保留完整历史和脱敏扫描。                                                                    |
| 同上                                                   | L1 组件、前端、后端、依赖                        | legacy-components、legacy-frontend、backend、dependency-review；前端按变更范围判定。React 单测、端到端和严格预算另列作业。                             |
| 同上                                                   | 非草稿 PR 的 L2 前端、后端、跨浏览器             | ready-pr-full-frontend 在非草稿 PR 上执行完整前端；后端复用同 SHA 的集成和查询检查；editorial 三引擎矩阵提供跨浏览器证据。需验证非草稿事件和范围判定。 |
| 同上                                                   | PR Acceptance                                    | pr_acceptance 依赖必需作业成功。失败或取消时不会通过。CircleCI 状态名称与旧分支保护名称不同。                                                          |
| `editorial-cross-engine.yml`，复用调用                 | 编纂流程与视口矩阵                               | editorial 矩阵分别运行 Chromium、Firefox、WebKit，并保存截图与服务日志。                                                                               |
| `react-foundation.yml`，前端相关 PR 和主分支推送       | foundation                                       | react、react_budget 覆盖单测、构建、浏览器及严格预算。当前对其他变更也执行这些检查。                                                                   |
| `quality-inspection.yml`，每周一 06:17 UTC             | 依赖审计、断链                                   | `run_mode=weekly`，分别运行 dependencies、links。                                                                                                      |
| 同上，每月 1 日 07:17 UTC                              | 数据完整性、全量、视觉、Lighthouse、维护、三引擎 | `run_mode=monthly`，分别运行 data、regression、visual、lighthouse、maintenance、editorial 矩阵。维护包括 CodeQL SARIF、死代码、许可证和查询预算。      |
| 同上，手动 security / regression / all                 | 按套件执行                                       | `run_mode=inspection`，`inspection_suite` 选择对应集合。                                                                                               |
| `quality-manual.yml`，手动                             | 级别、类型、模块、页面、浏览器、视口、主题       | `run_mode=manual`，使用 `quality_*` 参数调用原 manual-runner。                                                                                         |
| `quality-release-validation.yml`，手动                 | 本地发布预检、GET 只读烟测                       | `release_preflight=true` 执行隔离预检；`run_mode=smoke` 需要 pages_url、api_url、expected_version。烟测仅使用 GET。                                    |
| `history-candidate-provenance.yml`，专用受保护分支推送 | 签名来源诊断                                     | 尚未等效迁移。provenance-diagnostic 明确阻断未配置的候选诊断。原工作流继续保留。                                                                       |

## 外部配置与未完成验证

- GitHub App 原生流水线定义须配置 PR 事件及主分支推送，确认自动触发和 SHA 回传。手动运行收到状态只能证明手动路径。
- 在 Project Settings 的 Project Setup 为原生定义分别建立周、月计划，配置分支与 `run_mode`。先在候选分支验证，再考虑切换主分支。记录实际调度时间、提交和作业结果。GitHub App 计划由平台管理，YAML 参数本身不会创建计划。
- CodeQL 本地分析输出 SARIF 制品。GitHub code-scanning 告警回传需要另行授权且限定权限的集成，目前没有配置。需确认 CodeQL 对本仓库的许可和上传能力。
- 签名来源诊断依赖独立核验的专用 macOS x64 执行器、批准的 SHA、签名公钥、隔离记录、受保护分支与发起人约束，以及独立的制品来源核验。须为 CircleCI 建立等效的可信执行和制品验证方案并实际验收。现有验证器明确检查 GitHub Actions 身份，禁止伪造这些环境变量。未完成前不得替换原诊断。
- 完整 React 生产制品总量上限为 18,000,000 字节。逐资源及启动预算仍独立生效。circleci-migration.md 中的历史测量沿用当时的上限。任何失败均阻止切换。

## 切换与回退

1. 在同一候选 SHA 上核对 PR 自动触发、非草稿 L2、隔离预检、手动参数和周月计划的实际作业及制品。
2. 验证签名来源、CodeQL 告警回传和只读烟测的权限及证据。保留旧 Actions 的结果和必要历史制品。
3. 获得单独授权后，才更新计划分支、分支保护所需检查名称及旧工作流启用状态。先确认新检查能够回传并阻止失败。
4. 回退时先恢复旧工作流及原必需检查，再停用新计划和触发器。保留失败记录，核对同一提交的检查回传。全过程不执行生产部署或生产数据库写入。
