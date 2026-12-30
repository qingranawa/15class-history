---
last_updated: 2026-12-26
updated_by: superpowers-memory:rebuild
triggered_by_plan: null
---

# Features

## Implemented

### Product Capabilities

#### 班级史事阅览

**Enables** — 访客浏览已发布的班级历史事件（正史/外史/戏史），按学期分组、时间线展示。
**Actors / Entry Points** — 访客 → React `/` → `frontend/src/features/records/` → `GET /api/records?type=&status=approved`
**Capability Boundary** — 仅展示 `status=approved` 的稿件。提供时间线、搜索、统计图、关系图谱视图。API 不可用时显示错误状态；旧静态回退已移除。
**References** — architecture.md §Record Status, ADR-003

#### 用户认证

**Enables** — 用户登录/注册/自动登录、进入账户页、激活本人班级身份、查看本人身份信息和修改密码，获取 JWT token 用于后续 API 鉴权。
**Actors / Entry Points** — 所有用户 → React `/login` → `POST /api/auth/login`, `POST /api/auth/register`, `GET /api/auth/me`; 已登录用户 → React `/account` → `GET /api/auth/roster/identity`, `POST /api/auth/roster/activate`, `PUT /api/auth/password`。`/account.html` 仅以 308 兼容跳转至 `/account`。
**Capability Boundary** — 首个注册用户自动成为 Chairperson。中文用户名被拦截。首页不再强制登录。班级身份在账户页通过准确姓名、完整考号和现有名册由服务端核验并持久化；班级身份与委员会职务是独立维度。账户页改密必须校验当前密码，不返回密码信息。开发模式同样执行服务端认证。
**References** — architecture.md §Scenario Sequences, ADR-002

#### 稿件管理（创建-编辑-审核-发布）

**Enables** — 执笔委员创建史事稿件（正史/外史/戏史），支持直接提交审核或保存为草稿。审定委员审核稿件（通过/驳回），通过后自动发布到前端。
**Actors / Entry Points** — DraftWriter → `POST /api/records`, `PUT /api/records/:id`, `POST /api/records/:id/submit-review`; Reviewer → `POST /api/records/:id/review`
**Capability Boundary** — DraftWriter 仅可编辑自己的草稿和退回稿。Reviewer 不可直接编辑史事正文。SupervisorGeneral+ 可管理所有稿件。
**References** — architecture.md §Record Status, see ADR-001

#### 素材资料管理

**Enables** — 素材四步内部流转：用户投稿 (submitted) → 执书委员已整理确认 (organized) → 进入编纂 (in_use) → 归档 (archived)；另有独立采纳反馈：待处理 (pending) / 已采纳 (accepted) / 未采纳 (rejected)。执笔委员查看已采用素材辅助写史。
**Actors / Entry Points** — 所有登录用户 → `POST /api/materials`（投稿）；登录用户 → React `/account` → `GET /api/materials?mine=1`（本人投稿）；MaterialCollector → `PUT /api/materials/:id`（整理状态）和 `PUT /api/materials/:id/decision`（采纳结果）
**Capability Boundary** — 素材类型：文字资料(text)、图片资料(image)、档案文件(file)。MaterialCollector 可管理所有素材状态和采纳结果；`mine=1` 由服务端强制按 submitter_id 过滤。

管理页 `/admin?tab=materials` 以表格展示素材，支持按标题、提交者搜索及按整理、采纳状态筛选。详情和编辑在对话框中打开；文字复用史事正文预览，图片由用户主动加载预览，档案通过安全链接打开。修改仍使用原有修订号和权限检查。
**References** — architecture.md §Material Status

#### 人物档案

**Enables** — 创建、编辑、删除班级成员和教师的人物档案，含外号、性别、年龄、特质、描述。
**Actors / Entry Points** — DraftWriter+ → `POST/PUT/DELETE /api/characters`；访客 → `GET /api/characters`
**Capability Boundary** — 人物档案与史事联动展示。关系图谱在原入口按需加载 D3-force 力导向布局，并对姓名墨迹及节点整体进行碰撞检测；仅以匿名接口返回的已公开史事统计共同出场，不代表现实关系。支持检索定位、缩放拖动、关联高亮和可访问人物目录；PNG 导出重新匿名请求、独立计算并可撤销。
**References** — architecture.md §Layering

#### 用户与权限管理

**Enables** — 管理员管理用户账号、修改角色、查看操作日志和系统配置统计，并设置首页默认年级。
**Actors / Entry Points** — SupervisorGeneral+ → `GET/PUT/DELETE /api/users`; Chairperson/EDC → `GET /api/logs`, `GET/PUT /api/config`; 访客 → `GET /api/config/public`
**Capability Boundary** — 角色和班级内容访问等级独立。Chairperson 与 ExecutiveDeputyChair 通过服务端角色映射获得全部委员会管理能力和最高班级内容访问能力；等级 0 不会覆盖委员会职务。原有同级或更高角色保护继续生效。
**References** — architecture.md §Layering

#### 普通用户投稿

**Enables** — 任何注册用户可提交文字素材投稿，并在账户页查看编委会是否采纳。
**Actors / Entry Points** — 所有登录用户 → React `/submit` → `POST /api/materials`; 已登录用户 → React `/account` → `GET /api/materials?mine=1`
**Capability Boundary** — 投稿内容需同时填写标题和正文。投稿后进入 `submitted` 内部状态和 `pending` 采纳结果，采纳结果由 MaterialCollector 及以上角色更新。
**References** — architecture.md §Material Status

### Platform Capabilities

#### 权限分级系统

**Enables** — 角色层级 user→MaterialCollector→DraftWriter→Reviewer→SupervisorGeneral/DeputySupervisor→Chairperson/ExecutiveDeputyChair；最高委员会角色有明确的“委员会最高权限”语义，独立于 users.access_level 班级内容访问等级。
**Actors / Entry Points** — `middleware.js` → `withAuth()`（JWT 验证）→ `requireRole()`（角色检查）→ 各路由 handler
**Capability Boundary** — 角色存储在 users 表，每次请求从 DB 重新查询确保实时性。服务端根据 Chairperson 及以上角色计算最高有效权限；前端显示“委员会最高权限”，不把存储的 `Lv.0` 展示成最低权限。
**References** — architecture.md §Layering, `worker/src/utils.js` ROLE_LEVELS

#### 审计日志

**Enables** — 记录所有敏感操作（创建/更新/删除/审核/角色变更），含操作者、目标、详情、时间。
**Actors / Entry Points** — `middleware.js` → `createAuditLog()` → 各路由 handler 调用
**Capability Boundary** — 仅 Chairperson/ExecutiveDeputyChair 可查看日志。日志不可删除。
**References** — `worker/src/routes/users.js` handleListLogs

#### API 数据与错误状态

**Enables** — React 页面基于现有 API 客户端读取公开数据。
**Actors / Entry Points** — 访客 → React `/` → `frontend/src` 数据 Hooks → `/api/records` 等公开 API
**Capability Boundary** — React 是唯一业务前端；旧 `history/` 源码已移除。React 根据 API 状态显示数据或错误，统一承担页面渲染。
**References** — ADR-003
