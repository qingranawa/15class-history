# 班史 CircleCI 迁移试跑

仓库的 GitHub Actions 兼容流水线读取 `.github/workflows/ci.yml` 时，网页转换器不能解析本地可复用工作流 `editorial-cross-engine.yml`，流水线在创建任何作业前失败。此目录提供原生 CircleCI 2.1 配置，无需网页转换。

## 试跑范围

- `history-ci`：核心 lint、变更格式、类型、架构、单测、制品与预算、遮盖输出的 Gitleaks 差异扫描、后端与 MCP 回归、React Chromium、独立且不允许失败的 React 性能预算、编纂三浏览器。浏览器与性能门禁分别报告，预算失败不会掩盖浏览器结果，也不会被视为通过。
- `history-release-preflight`：设置布尔参数 `release_preflight=true` 才运行；只构建、校验和用隔离数据演练，不需要 Cloudflare 凭据，不发布。
- 非 main 比较基线是与当前 origin/main 的共同祖先；main 默认比较上一提交。如需对齐 GitHub 的精确事件范围（例如多提交推送或以其他分支为目标），手工传入对应的完整 `base_sha`。未配置前，main 默认范围不能当作完整推送事件扫描。
- 不移除或停用 GitHub Actions，不改变 PR 要求检查、CircleCI 组织权限或生产设置。

## 尚未切换

旧 Actions 的定时巡检、手工矩阵、诊断 runner、部分分层前端和视觉检查，以及只读线上烟测，仍由原配置保留。验证相同提交下两边结果后，再逐个迁移触发条件并替换受保护分支的要求检查。生产 Cloudflare 发布不在当前 Actions 工作流中，不能把发布前校验视为发布完成。

GitHub Actions 迁移的触发映射、验收矩阵、权限边界和回退步骤见 [`docs/operations/github-actions-migration.md`](../docs/operations/github-actions-migration.md)。CircleCI 配置保留用于同一 SHA 对照和回退；尚未用真实 GitHub/CircleCI 运行结果替代验收。
