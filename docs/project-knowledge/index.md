---
last_updated: 2026-12-26
updated_by: react-migration-takeover
triggered_by_plan: null
covers_branch: main
---

# Project Knowledge Index

本地 main 基线 `4b93753`（PR #44）。代理执行规范见 [AGENTS.md](../../AGENTS.md)。当前实现以 [README](../../README.md)、[React 前端架构](react-frontend-architecture.md)、[React Pages 构建](../operations/react-pages-build.md) 为入口。早期 QA 与切换回执按原时点归档；当前部署及 CI 以实际运行记录核验。

- [接管审计报告（2026-12-17）](../qa/react-migration-takeover-audit.md) — **历史接管证据**：GitHub/PR/CI/Cloudflare/D1/MCP 实况、七阶段真实进度、修复与外部阻塞。
- [七阶段验收报告（2026-12-17）](../qa/react-migration-stage-acceptance-2026-12-17.md) — 49 项任务计数、逐阶段验收证据、测试结果与需审批事项。
- [生产切流与回滚手册](../operations/react-production-cutover-runbook.md) — **已执行（2026-12-17）**：生产快照、执行结果、生产部署、安全整改、验证与回滚演练记录。

- [react-migration-plan.md](react-migration-plan.md) — 历史迁移规划（`main@886b4ed` 基线），顶部已标注被 2026-12-17 审计取代；不再代表当前状态。
- [react-foundation.md](react-foundation.md) — 阶段二/三历史建设记录，顶部已标注被接管审计取代。
- [react-foundation-performance-baseline.md](../qa/react-foundation-performance-baseline.md) — legacy 与 React 空壳五轮冷/暖加载基线、构建字节预算及测量局限。
- [react-migration-security-remediation.md](react-migration-security-remediation.md) — 独立 P1 安全/发布事项、当前证据、责任人确认与整改门槛。
- [ci-cd-quality-assurance.md](ci-cd-quality-assurance.md) — CI/CD 长期质量保障规范，列明 L0—L5、触发、范围分析、验收和能力状态，已随 PR #20 合并至 main。
- [feature-parity-contract.json](../qa/feature-parity-contract.json) — legacy 与 React 迁移的功能/测试证据清单。
- [ci-budgets.json](../qa/ci-budgets.json) — 静态产物、视觉回归预算与矩阵基线。
- [React 视觉回归入口](../../scripts/ci/run-react-visual-regression.mjs) — 对规范 React 制品执行视口与主题回归。旧截图基线目录已移除。
- [architecture.md](architecture.md) — React SPA、Pages Functions/Worker 与 D1；角色权限、状态机和会话数据流。
- [tech-stack.md](tech-stack.md) — React、TypeScript、Vite、React Router 与 Workers/D1 的当前依赖版本。
- [features.md](features.md) — 当前史事、投稿、编纂、账户与管理能力，含素材管理工作区、人物关系图谱及 API 错误边界。
- [conventions.md](conventions.md) — 双引号+分号 ES2022+, REST JSON API, BEM CSS, Conventional Commits。
- [decisions.md](decisions.md) — 3 条 ADR: Workers+D1 迁移, JWT+PBKDF2 认证, 历史静态回退（已被 React 迁移取代）。
- [glossary.md](glossary.md) — 15 条领域术语: 正史/外史/戏史, 7角色, status 状态机。
- [editorial-governance.md](editorial-governance.md) — 班史编纂治理：收录原则、史料真实性、人物尊重、史事撰写风格、排版及审核纪律。 `/admin?tab=review` 汇集授权范围内治理审议；访问范围扩大先申请、独立审定后再执行，与稿件审核、先行修订后续审议分开。

- [标准远程 Agent MCP 接入及授权](../api/public-agent-mcp.md) — 独立公开接口、自助客户端登记、站内授权、75 项原私有工具映射及发布验证。用户可从 `/guide#agent-mcp` 阅读详细接入指南。

- 公共页脚为组织标识、编纂事务（`/principle`、`/contribute`、`/joinus`）与服务支持（`/guide`、`/rights`、`/mcp-connect`）三栏，底部为版权及 GitHub 入口。首页保留史籍封底；专用宪章阅读器、登录与管理台原有布局不变。
- [招募受理与邮件服务交接](../operations/recruitment.md) — `/joinus` 的岗位详情和咨询、`/joinus/apply` 独立申请及本人进度与 `/admin?tab=recruitment` 的审核、配置、监护核验。未经独立批准的政策、邮件和联系方式配置不开放。
- 个人事务中心：`/account` 桌面概览、移动事务目录，`tab=overview|identity|security|apps|submissions|applications|tickets|notifications` 独立视图，兼容 `mcp_link` 配对与旧工单链接。公告与文件通知提供既有已读能力；其他事务反馈通过各自业务记录获取，不虚构统一消息或会话清单。
- 统一身份认证与账户安全 V1 为未上线候选，默认关闭新入口，现有账户与授权保持；参见 [架构契约](../operations/auth-unified-v1-contract.md)、[迁移与回退](../operations/auth-unified-v1-runbook.md)、[候选验收状态](../operations/auth-unified-release-readiness.md)。
- [权利保障与监督受理接口](../api/rights-contract.md) — `/rights` 权利告知与导航、`/rights/ticket` 专用事务工单、`/rights/records` 本人史事授权查询、`/rights/query` 凭证查询及 `/rights/report` 独立监督举报；`/account?tab=tickets` 本人工单，`/admin?tab=tickets` 审议办理、监护核验与主任/常务副主任制度配置对话框，`/admin?tab=reports` 独立监督举报。正式政策、实际授权、回避、保密与通知配置须分别满足。

- [公告与委员会文件发布接口](../api/publications.md) — 公告、正式文件分别存储和审发；路由 `/announcements`、`/announcements/documents` 与独立后台；可见范围同时约束列表、正文、版本、附件和通知。真实发文授权及定时调度配置独立核验。

- [雁过留声：在线评注接口](../api/record-comments-contract.md) — 史事公开范围、身份核验、同意、审议、本人撤回、保密、实际受理配置及保留清理，旧本机评注不迁移。后台评论审议 `/admin?tab=comments`。
