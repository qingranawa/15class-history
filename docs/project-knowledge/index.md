---
last_updated: 2026-12-17
updated_by: react-migration-takeover
triggered_by_plan: null
covers_branch: phase6/preview-acceptance
---

# Project Knowledge Index

- [接管审计报告（2026-12-17）](../qa/react-migration-takeover-audit.md) — **当前状态入口**：GitHub/PR/CI/Cloudflare/D1/MCP 实况、七阶段真实进度、修复与外部阻塞。
- [七阶段验收报告（2026-12-17）](../qa/react-migration-stage-acceptance-2026-12-17.md) — 49 项任务计数、逐阶段验收证据、测试结果与需审批事项。
- [生产切流与回滚手册](../operations/react-production-cutover-runbook.md) — **已执行（2026-12-17）**：生产快照、执行结果、生产部署、安全整改、验证与回滚演练记录。

- [react-migration-plan.md](react-migration-plan.md) — 历史迁移规划（`main@886b4ed` 基线），顶部已标注被 2026-12-17 审计取代；不再代表当前状态。
- [react-foundation.md](react-foundation.md) — 阶段二/三历史建设记录，顶部已标注被接管审计取代。
- [react-foundation-performance-baseline.md](../qa/react-foundation-performance-baseline.md) — legacy 与 React 空壳五轮冷/暖加载基线、构建字节预算及测量局限。
- [react-migration-security-remediation.md](react-migration-security-remediation.md) — 独立 P1 安全/发布事项、当前证据、责任人确认与整改门槛。
- [ci-cd-quality-assurance.md](ci-cd-quality-assurance.md) — CI/CD 长期质量保障规范，列明 L0—L5、触发、范围分析、验收和能力状态，已随 PR #20 合并至 main。
- [feature-parity-contract.json](../qa/feature-parity-contract.json) — legacy 与 React 迁移的功能/测试证据清单。
- [ci-budgets.json](../qa/ci-budgets.json) — 静态产物、视觉回归预算与矩阵基线。
- [visual-baselines/](../../tests/visual-baselines/) — Chromium 页面、响应式视口与主题的已审阅截图基线。
- [architecture.md](architecture.md) — Serverless 单服务 + 静态前端结构。Key points: 7角色权限系统, Record/Material 双 FSM, 登录→API→回退数据流。
- [tech-stack.md](tech-stack.md) — Cloudflare Workers/D1 + 原生 JS 前端。Key points: wrangler ^4.0.0, Chart.js/vis-network CDN, 无构建工具。
- [features.md](features.md) — 8 项已实现能力。Key points: 史事审核发布, 素材四步流转, 权限分级, 静态回退。
- [conventions.md](conventions.md) — 双引号+分号 ES2022+, REST JSON API, BEM CSS, Conventional Commits。
- [decisions.md](decisions.md) — 3 条 ADR: Workers+D1 迁移, JWT+PBKDF2 认证, 静态数据回退。
- [glossary.md](glossary.md) — 15 条领域术语: 正史/外史/戏史, 7角色, status 状态机。
- [editorial-governance.md](editorial-governance.md) — 班史编纂治理：收录原则、史料真实性、人物尊重、史事撰写风格、排版及审核纪律。
