---
last_updated: 2026-12-26
updated_by: superpowers-memory:rebuild
triggered_by_plan: null
---

# Architecture

## Pattern Overview

Serverless 单服务 + React 单页前端。Cloudflare Pages 从 `frontend/` 构建并托管 React/Vite 产物，Pages Functions 提供同源 REST API；`worker/src/` 保持 API 行为镜像并由隔离 D1 集成测试对照。旧 `history/` 业务前端已经从本分支移除；历史版本用于追溯，兼容 URL 由 React 承接。

## System Context

- **Browser** — 用户通过浏览器访问前端页面，JS 调用 API
- **Cloudflare Pages** — 托管 `frontend/dist` 中的 React 资源，并运行 `functions/` API
- **Cloudflare Workers** — `worker/src/` 维护同契约的 API 实现
- **Cloudflare D1 (SQLite)** — 持久化数据库，通过 Worker binding 访问
- **GitHub (qingranawa/15class-history)** — 源码仓库，发布使用已核验制品并取得独立批准；生产版本以部署记录为准

## Layering

### Frontend (`frontend/`) — React 页面与业务组件
- 挂载与路由：`frontend/src/main.tsx`、`frontend/src/app/router.ts`、`frontend/src/routes/`
- 业务域：`frontend/src/features/records/`、`account/`、`editorial/`、`admin/`、`information/`
- 同源 API、React Query 与会话：`frontend/src/api/`、`frontend/src/session/`
- 视觉 Token、基础组件和业务域样式：`frontend/src/styles/`、`frontend/src/components/`、各 feature CSS
- canonical 账户路由：`/account`；旧路径由 Pages `_redirects` 308 兼容跳转

### API Worker (`worker/src/`) — RESTful 后端
- 入口: `index.js` — URL 路径路由分发
- 认证: `worker/src/routes/auth.js`（登录、注册、本人信息、密码、名册身份查询与绑定）
- 核心域: `worker/src/routes/records.js`（史事）、`worker/src/routes/characters.js`（人物）、`worker/src/routes/materials.js`（素材）
- 管理: `worker/src/routes/users.js`（用户、日志、配置）
- 基础设施: `worker/src/utils.js`（JWT/PBKDF2/CORS）、`worker/src/middleware.js`（认证、权限、审计）

### Database (`worker/schema.sql`) — D1 (SQLite)
- `users` / `records` / `characters` / `materials` / `audit_logs` / `system_config`

调用方向: React → Pages Functions 或 Worker API → D1。前端不直接访问 D1，服务端按请求身份和服务端角色权限授权。

## Scenario Sequences

### 登录与数据加载

浏览器加载 React SPA，React Router 选择页面组件。账户登录通过 `/api/auth/login`
取得会话令牌；会话恢复时 `/api/auth/me` 校验令牌并返回当前用户、角色、班级访问等级和
`rosterVerified`。业务数据由 React Query 通过同源 API 客户端读取，按会话身份隔离缓存。

### 稿件审核流程
```mermaid
sequenceDiagram
  actor DW as 执笔委员
  participant Frontend
  participant Worker
  participant D1
  actor RV as 审定委员

  DW->>Frontend: 创建稿件 + 勾选"直接提交审核"
  Frontend->>Worker: POST /api/records { status: 'pending_review' }
  Worker->>D1: INSERT records status='pending_review'
  Worker-->>Frontend: { id, message: '已提交审核' }
  RV->>Frontend: 待审列表 → 审核通过
  Frontend->>Worker: POST /api/records/:id/review { action: 'approve' }
  Worker->>D1: UPDATE records SET status='approved'
  Worker-->>Frontend: { status: 'approved' }
```

## Key Object FSMs

### Record Status
```mermaid
stateDiagram-v2
  [*] --> draft: 创建稿件
  draft --> pending_review: 提交审核 (submit-review / PUT status)
  rejected --> draft: 编辑保存
  rejected --> pending_review: 重新提交
  pending_review --> approved: 审核通过 (review approve)
  pending_review --> rejected: 驳回 (review reject)
  approved --> [*]
```

### 投稿采纳反馈

`materials.status` 继续表示后台整理流程；`materials.decision` 单独表示编委会对投稿内容建议的反馈：

```mermaid
stateDiagram-v2
  [*] --> pending: 用户投稿
  pending --> accepted: 编委会采纳
  pending --> rejected: 编委会未采纳
  accepted --> rejected: 重新评估
  rejected --> accepted: 重新评估
```

账户页通过 `GET /api/materials?mine=1` 由服务端按当前用户过滤投稿。MaterialCollector 及以上角色通过 `PUT /api/materials/:id/decision` 更新采纳结果。

### 班级身份绑定与委员会角色权限

已登录用户在 `/account` 仅通过准确姓名和完整考号绑定现有账户。
`POST /api/auth/roster/activate` 由已登录账户提交完整考号和准确姓名，服务端精确核对名册资料、限制错误次数并原子绑定身份；
`GET /api/auth/roster/identity` 只返回当前用户自己的姓名与考号。`/api/auth/me` 响应
与 MCP scope 保持不变。已绑定状态在刷新和重新登录后由 D1 恢复；撤销、重复绑定和重新
签发继续遵守名册服务端规则。

`users.role` 和 `users.access_level` 是独立维度。`Chairperson` 与
`ExecutiveDeputyChair` 是 `ROLE_LEVELS=5` 的最高委员会角色；管理 API、受限内容管理和
最高权限路由按服务端角色授权。委员会角色不要求先绑定班级身份，名册绑定也不改写角色；
`access_level` 仍表示班级内容等级。

### Material Status
```mermaid
stateDiagram-v2
  [*] --> submitted: 用户投稿
  submitted --> organized: 已整理确认 (PUT status='organized')
  organized --> in_use: 标记已采用 (PUT status='in_use')
  in_use --> archived: 归档 (PUT status='archived')
  archived --> [*]
```

## Key Design Decisions

- **[全栈迁移至 Cloudflare Workers + D1]** — see ADR-001
- **[JWT HMAC-SHA256 + PBKDF2 密码哈希]** — see ADR-002
- **静态数据回退层（ADR-003 历史决策）** — 现行 React 前端通过 API 读取档案，失败时显示错误状态。旧静态回退已移除。
