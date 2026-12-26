# AGENTS.md

本文件适用于全仓库开发工作。以源码、锁文件和测试核验技术现状，以当前授权确定操作范围；历史记录用于追溯。

## 工作边界

- 开始工作前核查分支、HEAD、工作树及任务涉及的实际代码。保留已有未提交修改及其他人的工作，使用可追溯、可回退的 Git 操作。禁止覆盖历史的硬重置和强制推送。
- 在授权范围内实施任务。技术重构须保持页面视觉、班史文案、业务规则、身份权限、数据库结构及历史档案。
- 按本地修改、提交、推送、合并和生产部署分别落实授权；生产配置及真实数据操作须获得明确授权。

## 系统架构与开发方式

- 唯一业务前端位于 `frontend/`，使用 React 19、TypeScript、Vite、React Router、TanStack Query、Tailwind CSS。以依赖锁文件确认实际版本。
- 路由、兼容跳转和全局布局由 `frontend/src/app/` 管理；共享 UI 使用 `frontend/src/components/`，业务模块使用 `frontend/src/features/`；API 与会话分别放在 `frontend/src/api/`、`frontend/src/session/`。
- 复用共享组件及语义化设计令牌；业务域保持各自版式、响应式和交互规范。遵守 [共享 UI 组件规范](frontend/UI-COMPONENTS.md)，按钮、表单、对话框和通用请求状态使用共享实现。
- 业务页面统一采用 React 组件、路由和服务端数据接口；旧 `history/`、静态数据回退、全局业务脚本及 iframe 页面包装均已淘汰。禁止通过 `?dev=true` 等方式绕过认证。
- 规范路径为 `/`、`/records/:recordId`、`/login`、`/account`、`/submit`、`/editorial`、`/admin`、`/principle`、`/guide`、`/contribute`、`/joinus`。历史路径只经明确的兼容跳转承接；新增站内链接采用规范路径。维护深层刷新、查询参数、浏览器历史及 API 路由隔离。
- Pages Functions（`functions/api/[[path]].js`）与 Worker（`worker/src/`）共同维护 API 契约；重构时同步保持两者的响应及权限语义一致。数据库为 Cloudflare D1。

## 权限、隐私与史料

- 服务端负责认证、角色权限、班级身份、内容访问等级及数据可见性；前端入口和路由守卫仅负责界面行为。权限按服务端已验证身份计算；角色等级和内容访问等级分别管理，角色能力通过服务端计算，禁止把角色等级写成永久内容访问权限、信任客户端自报权限或绕过授权。
- 使用隔离的本地数据库、合成夹具及测试账号。禁止将真实名册、敏感档案、生产凭据、个人身份资料或数据库备份写入源码、日志、快照、测试夹具、构建产物或公开仓库。
- 维护 API/MCP scope、身份绑定、权限拒绝及会话缓存隔离；API 失败时显示错误状态，已淘汰的静态档案回退保持关闭。
- 保持史料原始事实和证据链，遵循 [编纂治理规则](docs/project-knowledge/editorial-governance.md)。原始史事、已审定记录和历史凭证的改写须单独授权。遵循 [项目约定](docs/project-knowledge/conventions.md) 的文种、代码和数据规范。

## 本地构建与验收

Node 最低版本 24.15.0；现行严格 CI/性能基准固定 Node 24.24.0。安装依赖使用各自锁文件：

```sh
npm ci
npm --prefix frontend ci
npm --prefix frontend run dev
```

如需运行 API，另在 `worker/` 安装依赖并使用隔离环境。Vite 负责前端开发服务；数据库和认证由独立的 API 环境提供，生产权限保持隔离。

根据修改范围选择实际验证：

- `npm run format:check`、`npm run check:architecture`、`npm run check:feature-parity`：格式、架构、业务迁移边界。
- `npm run check`：根项目静态检查、类型、单元、集成及公共产物安全检查。
- `npm --prefix frontend run build`：类型、共享 UI、生产构建、产物扫描及严格性能预算。
- `npm run test:browser`、`npm run test:components`、`npm run test:layout`：前端回归；涉及路由、认证、交互或视觉的变更按需覆盖 Chromium、Firefox、WebKit、桌面和移动视口。
- `npm run test:visual`：基于同一份合成资料对照候选与冻结基线；基线保持不变，修订须另行审核。
- 后端、权限、D1 或编纂工作流变更执行相应单元、集成及跨引擎测试，覆盖拒绝与异常路径。

保留既有测试及门禁标准，完整记录测试结果、未执行项和环境阻塞。验收报告分别列明本地测试、提交、合并及上线状态。

## 发布与文档

- 正式 Pages 构建入口为 `npm run build:pages:react`，唯一生产静态产物为 `frontend/dist`，与同提交的 Pages Functions 一起发布；`npm run build:pages:release` 用于本地和 CI 的严格预检及产物暂存。
- 生产切换、回滚、Pages 配置、D1 迁移及生产数据处理均须另行明确授权，按 [React Pages 构建与发布约定](docs/operations/react-pages-build.md) 与 [生产切换手册](docs/operations/react-production-cutover-runbook.md) 执行。
- 修改现行功能、路径、架构或运行方式时同步更新 [README](README.md)、[项目知识索引](docs/project-knowledge/index.md) 及相关权威文档；避免重复维护同一事实。
- 保留历史规划、ADR、审查回执、QA 记录的原始时点和历史事实。通过现行索引标注历史材料的适用范围，保留原始证据。

## Git 提交身份与签名

- 执行清然授权的项目维护提交时，Author 与 Committer 均使用 `清然 <github@qingran.vip>`。`qingranawa` 是 GitHub 账号名，不作为 Git 作者或提交者姓名。
- 提交前核对远端归属、目标分支及工作树，并以 `git var GIT_AUTHOR_IDENT`、`git var GIT_COMMITTER_IDENT` 验证两种实际身份；发现局部 Git 配置或环境变量覆盖时先纠正，再提交。
- 保留项目现有签名、质量检查及发布要求。明确要求 OpenPGP/GPG 的场景不得用 SSH 替代；允许 SSH 时须实际验证签名。不得为了完成提交而关闭签名、替换未获授权的密钥或绕过质量门禁。
- 提交后运行 `git log -1 --format='%H %an <%ae> | %cn <%ce> | %G?'`、`git verify-commit HEAD`，并核对推送后的 SHA、GitHub 账号关联及签名验证状态。
- 真实其他贡献者、自动化机器人以及平台生成的合并提交保留实际身份，不将其伪装为清然。历史记录、签名和标签不得未经授权重写。
- 同时遵循本机共享 Agent 规范 `~/.agents/git-workflow.md`（Windows 为 `%USERPROFILE%\.agents\git-workflow.md`）；项目更严格的规定优先。
