# 15班史记

2025级15班的班级历史记录、档案阅览与编纂网站。真实班级档案及名册由受控系统管理，凭据通过私密配置管理。

## 当前实现

- 前端：`frontend/`，React 19、TypeScript、Vite、React Router 7、TanStack Query、Tailwind CSS；共享 UI 和业务域组件按职责划分。
- API：`functions/api/[[path]].js`（Cloudflare Pages Functions）与 `worker/src/`（Cloudflare Worker），共享同一 API 契约；数据库为 Cloudflare D1。
- 生产制品：`frontend/dist`；仓库已删除旧 `history/` 业务前端。兼容路由承接历史 URL；API 失败时显示错误状态。
- 统一身份认证与账户安全 V1 为独立候选，涵盖账户凭据、会话管理和兼容迁移；入口默认关闭，实际开放以正式站点服务端能力为准。已有账户、名册、角色权限和 MCP 授权保持，候选验证不代表生产上线。

## 页面与入口

| 路由                                                                 | 用途                                                             |
| -------------------------------------------------------------------- | ---------------------------------------------------------------- |
| `/`                                                                  | 史事、搜索、学期、人物（关系图谱）、列传、年表、专题与统计等栏目 |
| `/records/:recordId`                                                 | 史事深层链接                                                     |
| `/login`、`/account`                                                 | 登录注册、个人事务中心（分类工作区与身份绑定）                   |
| `/submit`、`/editorial`、`/admin`                                    | 投稿、编纂与管理（按服务端权限及入口条件）                       |
| `/admin?tab=materials`                                               | 素材列表、搜索筛选、详情预览与整理操作                           |
| `/admin?tab=recruitment`、`/admin?tab=tickets`、`/admin?tab=reports` | 招募管理、权利事项办理、监护核验及授权制度配置                   |
| `/principle`、`/guide`、`/contribute`                                | 编纂宪章、使用指南、投稿指南                                     |
| `/joinus`                                                            | 岗位详情、咨询与负责人联系入口                                   |
| `/joinus/apply`、`/joinus/apply/:id`                                 | 独立岗位申请、本人申请进度、补充材料与撤回                       |
| `/rights`                                                            | 权利告知、六类权益事务及服务导航                                 |
| `/rights/ticket`、`/rights/records`                                  | 专用工单办理、本人史事授权查询                                   |
| `/rights/query`、`/rights/report`                                    | 凭账号或安全凭证查工单、独立监督举报                             |
| `/account?tab=tickets`                                               | 本人提交的工单与办理时间线                                       |
| `/mcp-connect`                                                       | Agent MCP 自助接入                                               |

| `/announcements`、`/announcements/:id` | 公告与文件中心、正式公告详情 |
| `/announcements/documents`、`/announcements/documents/:id` | 委员会文件目录、正文及版本 |
| `/admin?tab=announcements`、`/admin?tab=documents` | 独立公告和文件管理（真实已授权人员） |

旧 `.html` 地址继续兼容；新代码优先使用规范路由。

后台 `/admin?tab=review` 集中办理稿件审核及正式治理审议；扩大已发布史事公开范围在访问等级工作区提交独立审议申请，审定通过仍待获准人员按原申请执行。先行修订的后续审议与正式入史审定分开。

史事在线评注「雁过留声」仅对完整已发布的公开史事开放。经核验身份及当期同意提交、独立审核后方能公开；本人可撤回，旧本机内容不读取、不上传、不删除。`/admin?tab=comments` 为获准审核员工作区；正式运营仍依实际政策、密钥和审核权限，未满足条件保持关闭。

招募与权利保障为独立业务。受理、后台审核和监护核验依各自正式政策及服务端配置；条件未满足时保持对应入口关闭，已核验的联系渠道才可公开。工程部署、真实受理配置与实际通知送达分别核验；服务端返回的开放状态为准。

## 本地开发与验证

Node.js >= 24.15.0（现行 CI 固定 24.24.0），npm。

```sh
npm ci
npm --prefix frontend ci
npm --prefix frontend run dev
```

运行 API 时使用隔离的本地 Worker/D1 与合成数据（另需在 `worker/` 安装依赖）。Vite 提供前端开发服务，API 环境负责数据库和身份认证。用 `npm run check` 执行根项目质量检查，`npm run test:browser` 做 React 浏览器回归，`npm --prefix frontend run build` 构建并检查严格性能预算。相关浏览器需先安装 Playwright 运行时。

## 发布与维护

正式 Pages 部署入口为 `npm run build:pages:react`，上传 `frontend/dist` 及同版本 Functions；`npm run build:pages:release` 仅为本地/CI 严格预检暂存入口。线上版本以实际部署记录为准。部署、生产 D1 迁移和真实数据处理须另行授权。

- [AI 编码代理与开发者工作规范](AGENTS.md)
- [项目知识总索引](docs/project-knowledge/index.md)
- [当前前端架构](docs/project-knowledge/react-frontend-architecture.md)
- [构建与发布约定](docs/operations/react-pages-build.md)
- [CI/CD 质量保障](docs/project-knowledge/ci-cd-quality-assurance.md)
- [统一身份认证 V1 架构契约](docs/operations/auth-unified-v1-contract.md)
- [迁移及回退手册](docs/operations/auth-unified-v1-runbook.md)
- [候选验收状态](docs/operations/auth-unified-release-readiness.md)

- [招募受理与邮件服务交接](docs/operations/recruitment.md)
- [权利保障与监督受理接口](docs/api/rights-contract.md)
- [在线评注接口及运营前置条件](docs/api/record-comments-contract.md)
- [公告与委员会文件接口及发布制度](docs/api/publications.md)
- [标准远程 Agent MCP 接入及授权](docs/api/public-agent-mcp.md)（自助接入入口：`/mcp-connect`；用户详细指南：`/guide#agent-mcp`；实际能力以线上配置为准）
