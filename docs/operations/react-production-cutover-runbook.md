---

title: "React 前端生产切流与回滚手册"
date: 2026-12-17
status: "executed-production-live"
---

**当前仓库范围**：下文曾使用旧版代码目录和产物的切换演练仅为历史证据。全量 React 迁移后，本分支不重新构建旧版制品；如果确需回滚，只能在维护人另行批准后，依据现有冻结流程恢复先前已核验的部署版本。生产 Git 部署开关、D1、路由绑定和真实数据不在本次修改范围。当前产物配置以 [React Pages 构建](react-pages-build.md) 为准。

# 班史 React 前端生产切流与回滚手册

> **执行状态（2026-12-17）：已获用户明确批准（“审批通过…直接上生产”）并执行。** 合并、生产切换、生产验证、安全配置整改与回滚演练均已完成；本手册保留为执行记录与后续发布参考。仍有外部阻塞：GitHub Actions（0 runner/账户额度）、真实最低版本浏览器/真机、线上 MCP 维护人确认；旧资源退役未开始。

## 0. 执行结果（2026-12-17）

- **合并**：PR #27 → main，合并提交 `279b00278f2f73e9e1753bdcbb0fb9d88970effc`（用户明确批准后）。
- **生产部署**：Cloudflare Pages 项目 `15class-history`，production 环境，部署 id `0162a167-1d38-43e2-b275-91f53101c3e7`（short `0162a167`）；`trigger.type=ad_hoc`、branch `main`、commit `279b002…`、`uses_functions=true`、绑定生产 `DB`；aliases 为 `https://history.qing-ran.cn`、`https://history.qingran.vip`，项目子域 `https://15class-history.pages.dev`。
- **产物一致性**：在合并 SHA 用 Node v24.24.0 重建（73 文件、754,530/754,688 B、`candidate_within_limits`）；生产 72/72 非 HTML 文件 SHA-256 一致，Pages 子域 `index.html` 剔除 Cloudflare Pages Analytics 注入后与本地逐字节一致（自定义域另含区域 Bot Management 注入）。
- **生产验证**：规范域 Chromium 320/390/768/1440 真实数据流程通过；Pages 子域 Firefox 390/1440、WebKit 390 通过；公共 API 200 JSON、匿名 `/api/auth/me` 401；CORS allow-origin 仅为规范来源。
- **回滚演练**：实际 rollback 到旧部署 `7bff9696-fce6-48bd-9ffe-cc10cf1d5406`，`history.qing-ran.cn` 返回旧版 `history/` 前端；再 rollback 到 `0162a167…`，传播完成后三个域名均恢复 React。旧部署 `7bff9696…` 保留。
- **安全整改**：Worker 与 Pages production/preview 的 `JWT_SECRET` 已轮换为 `secret_text`；CORS 收紧到 `https://history.qingran.vip`；仓库 `worker/wrangler.toml` 移除明文 JWT（commit `4282e92`）。旧值仅在 Git 历史，已失效，严禁恢复。
- **防旧版覆盖**：合并后观察到一个 Git 触发的旧构建 production 排队（`81e03c2b…`）及若干 preview；已关闭 Pages Git 自动部署（`deployments_enabled=false`、`production_deployments_enabled=false`、`preview_deployment_setting=none`），并删除 idle 的旧 production 排队构建 `81e03c2b…` 与 `0afbef80…`，未删除成功旧部署 `7bff9696…`。
- **剩余外部阻塞**：托管 Actions/Runner（仍 0）、真实最低版本浏览器/Safari/真机、线上 MCP；旧资源退役待稳定后另行审批。Pages 主项目 preview 环境仍绑定生产 D1，preview 当前禁用，未来启用前必须隔离。

## 1. 切换前生产快照（2026-12-17 执行前只读，历史）

| 资源                        | 当前实况                                                                                                                                                                                            |
| --------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Pages 项目                  | `15class-history`（production branch `main`；domains `15class-history.pages.dev`、`history.qing-ran.cn`、`history.qingran.vip`；Git source `qingranawa/15class-history`）                           |
| 当前生产成功部署 / 回滚锚点 | `7bff9696-fce6-48bd-9ffe-cc10cf1d5406`，2026-12-16T12:29:10Z，来源提交 `4575b643178ebeb82d38b67b820a68b5db437eaa`；实际域名仍返回旧版 `history/` 前端                                               |
| main@5301 的待发布          | `0afbef80-5043-4e90-a796-a23c0f93d8e5`（main@5301a0ec）所有 stages `idle`；不能假设 Git push 会自动完成 React 切换                                                                                  |
| Pages build 配置            | `build_command=""`、`destination_dir="history"`、`root_dir=""`；`preview_deployment_setting=none`                                                                                                   |
| Worker                      | `15class-history-worker`，最新部署 2026-12-16T12:29:39Z，绑定 `DB → 15class-history-db`；无自定义 route                                                                                             |
| 生产 D1                     | `15class-history-db`：`caaf84d4-e0eb-4533-ad74-e23996e95c43`                                                                                                                                        |
| 生产 Pages env 类型         | production：`JWT_SECRET=secret_text`、`CORS_ORIGIN=plain_text("*")`；preview 环境 `JWT_SECRET=plain_text`、CORS `*`                                                                                 |
| Worker env 类型             | `JWT_SECRET=secret_text`、`CORS_ORIGIN=plain_text("*")`                                                                                                                                             |
| 已演练的独立预览            | `15class-history-react-preview` deployment `cbb62c3c-6303-4c2d-a478-aa35b886352c`，URL `https://cbb62c3c.15class-history-react-preview.pages.dev`，仅预览 D1 `0f700a1d-e67b-4abd-a10d-4ca973691b56` |
| 旧版代码/构建               | `history/`、`dist/release` 保留；`npm run build:pages:release` 可重复构建（62 文件、0 条旧静态档案）                                                                                                |

## 2. 授权与前置条件（全部满足才可进入执行）

### 2.1 明确批准（缺一不可）

- [ ] 维护人批准把本次 `phase6/preview-acceptance` 分支/PR 合并到 `main`（记录批准人、时间、批准的精确 HEAD SHA）。
- [ ] 维护人明确批准将 React 前端及同源 Pages Functions 部署到生产项目 `15class-history`，并批准变更窗口与生产回滚演练。
- [ ] 如要整改安全配置（仓库明文 JWT、CORS allowlist、Pages preview JWT 类型、main 保护），先取得单独明确批准；未批准则必须由维护人书面接受风险，否则不得切流。
- [ ] 如未来需修改 D1 schema/数据或 Worker，另行取得批准与备份方案；本次迁移计划不修改 D1、Worker、MCP。

### 2.2 技术与外部验收

- [ ] GitHub Actions 恢复：`CI`、`React foundation` 等正式 workflow 在本分支/最终合并 SHA 上真实执行并通过（当前 0 runner，因账户付款/额度失败零步骤）。或维护人接受指定自托管 runner 的等价正式结果。
- [ ] 外部验证缺口关闭或由维护人书面风险接受：Chrome/Edge 111、Firefox 128、Safari 16.4/iOS Safari、真实中端 Android/iOS 性能；线上 MCP 版本/契约/权限维护人确认。
- [ ] 审批的最终源码 SHA 上，本地/CI 重新生成一次可追溯构建产物：前端 TS strict、Vite、扫描/清单/哈希、完整业务预算、根单元/集成/旧版 release 均通过。验收命令见 `docs/qa/react-migration-stage-acceptance-2026-12-17.md`。
- [ ] `frontend/dist/RELEASE-ARTIFACT-APPROVAL.txt` 的 `source-commit` 必须等于最终部署 SHA；禁止在脏工作区或非该 SHA 的旧产物上切流。

## 3. 切换前记录与备份（只读/非破坏）

1. 通过 Cloudflare API/控制台记录当前生产 deployment id、short id、created_on、aliases、生产域名列表、Git trigger、build_config、uses_functions、D1/Worker 绑定与 envid 类型（只记类型，不记秘密值）。
2. 确认回滚锚点 `7bff9696…` 的专属 URL 和当前生产域名可访问并保存响应证据；不要删除该部署。
3. 记录当前 Worker 部署 id/version 与 D1 绑定；本次前端迁移不部署 Worker、不执行 D1 写入/迁移。为防意外，可由管理员按既有流程记录 D1 Time Travel bookmark（只读获取）与生产数据备份；任何恢复操作另行批准。
4. 记录 GitHub 上批准的 PR、合并策略、合并提交 SHA；保存 CI run ID 与 artifacts。

## 4. 生产切换步骤（获批后按顺序仅执行一次）

1. **合并**：按批准策略将 PR 合入 `main`，记录合并 SHA。不得 force-push main，不改写既有历史，不删除旧分支。
2. **检出与构建**：在干净工作区检出合并 SHA；用仓库固定的 Node v24.24.0（官方 ZIP SHA-256 校验）安装 root/frontend 依赖（`npm ci` / `npm ci --prefix frontend`），执行：
   - `npm --prefix frontend run build`；确认 `sourceCommit`=合并 SHA、`production_approval` 仍未授予但这是切换审批所依据的构建；保存完整输出与 `BUILD-MANIFEST.txt`/`RELEASE-ARTIFACT-APPROVAL.txt` 的 SHA-256。
   - `npm run build:pages:release` 与旧版检查作为回滚/兼容基线。
3. **构建 Pages Functions**：从同一 SHA 的 `functions/` 生成 Pages Functions 单 Worker bundle 与 `_routes.json`（预览演练使用 `wrangler pages functions build functions --minify` 与 `nodejs_compat` 构建标志；生产最终 bundle 由批准的执行者以锁定工具重现并记录哈希）。确认路由仅覆盖 `/api/*`，且源码未改后端。
4. **上传与创建生产部署（等价于已演练的预览直传流程，目标改为生产项目/生产分支，必须已有批准）**：
   - 使用 Cloudflare Pages 直传 API 向项目 `15class-history` 上传同一组 `frontend/dist` 资产（73 文件，含 `.vite/manifest.json`）并注册 manifest；短期上传令牌只保留在执行进程内，不写入仓库/日志/终端输出。
   - 以 `branch=main`（生产环境的 production branch；注意与预览的 `react-preview` 区别）创建 deployment，multipart 携带 `manifest`、`_worker.js`（由同 SHA functions 构建）与 `_routes.json`、`commit_hash`=合并 SHA、`commit_message`、`commit_dirty=false`。不要附加会把预览 D1/错误绑定带入生产的配置；绑定由项目 production env 现有的生产 `DB`、`JWT_SECRET`、`CORS_ORIGIN` 决定。
   - 记录新 deployment id/short id/url、environment=production、trigger commit_hash、uses_functions=true。**不要**修改 Pages 项目的 Git source 配置或生产 D1/Worker；如发现生产项目不接受 ad-hoc 直传，停止并回到维护人重新批准方案，不擅自改生产设置。
   - 若组织选择由管理员用已授权 Wrangler/控制台执行等价发布，必须保持同一扫描产物、同源 Functions、同一绑定与相同验证项。
5. **生产验证（只读）**：见 §5；全部通过才宣布切换成功。
6. **记录**：将审批文本、合并 SHA、构建证据、部署 id、逐文件哈希比对、生产 smoke 输出与时间写入阶段七验收记录。

## 5. 生产验证清单（切换后立即执行）

1. `https://history.qing-ran.cn/`、`https://history.qingran.vip/`、`https://15class-history.pages.dev/` HTTP 200，返回 React `index.html`（含 `/assets/index-*.js`，无 `js/core/main.js`）。
2. 对本地 `frontend/dist` 与新生产部署逐文件比对 SHA-256（73/73）；`index.html` 允许剥离 Cloudflare Analytics 注入后比较；记录任何差异。
3. 运行非破坏只读的 `frontend/scripts/preview-smoke.mjs`（环境变量 `REACT_PREVIEW_URL=https://history.qingran.vip`；三引擎 × 320/390/768/1440；确认真实生产 D1 的公开记录可读、筛选/阅读/旧入口/登录页正常，0 页面异常、无同源资产/关键 API 非预期失败；如脚本期望“至少一条公开记录”或“正史”在特殊时点不成立，先与维护人确认后调整，不隐藏真实失败）。
4. 历史链接：`/history/index.html?view=grade&grade=八上` → `/` 且保留参数；`/login.html`、`/account`、`/admin.html` 可直接刷新；`/account.html` 与 `/history/account.html` 必须 308 到 `/account` 并保留查询参数；未登录访问受保护接口为 401。最高委员会角色的权限由服务端角色映射判定，独立于班级身份状态和内容等级字段。
5. API 只读：`/api/config/public`、`/api/records?type=zhengshi&status=approved`、`/api/characters`、`/api/commemorations/today` 返回预期结构；`/api/auth/me` 匿名 401。MCP 只读/权限回归使用维护人提供的线上 MCP 端点按合同执行（本次无该端点，不伪造）。
6. 确认错误率/请求日志无系统性 5xx；记录生产 deployment 与域名响应头。

## 6. 回滚方案（触发即执行，旧前端/D1 不改动）

### 6.1 触发条件（任一）

- 生产路由 5xx、静态资源大面积 404/白屏、登录/权限异常导致越权或不可用；
- 关键历史链接（`.html` 入口、`reading*` 深链、重定向）失效且短时无法修复；
- 出现受限数据/名册/密钥进入公开产物的证据；
- 用户/管理员核心流程发生阻断性回归。

### 6.2 执行步骤

1. 立即停止进一步发布，保留当前错误 deployment id 与证据。
2. 在 Cloudflare Pages 项目 `15class-history` 将生产回滚到 **`7bff9696-fce6-48bd-9ffe-cc10cf1d5406`**（当前成功旧前端部署；或使用管理端已授权的等价 Pages rollback/重部署旧提交操作）。不修改生产 D1、Worker、MCP、密钥。
3. 验证生产域名再次返回旧版 `history/` 首页（含 `js/core/main.js`）且 `history.qing-ran.cn`、`history.qingran.vip`、`15class-history.pages.dev` 均正常；API/数据库读写没有被这次前端回滚影响。
4. 若故障涉及 D1/Worker（本次切流不应修改它们），立即停止，按另行批准的备份/版本回滚程序处理，不在本手册授权内自行恢复。
5. 记录回滚时间、操作者、原因、旧/新 deployment id、验证结果、对用户影响；React 修复后在隔离预览重新验收并再次申请切换。

### 6.3 回滚能力现状

- 旧生产部署 `7bff9696…` 保留且 `GET deployment` 确认存在，是已保留的回滚锚点；
- 旧版 `history/` 与 `dist/release` 可重建；
- **生产回滚演练已于 2026-12-17 执行**：rollback 到 `7bff9696…` 后 `history.qing-ran.cn` 实测返回旧版；再 rollback 到 `0162a167…` 并等待传播后三域名恢复 React。演练期间个别域名/请求曾短暂超时或延迟，属边缘传播/网络观测；回滚锚点与恢复均验证有效。

## 7. 切换后退役（仅另行批准）

- React 在批准窗口稳定运行并确认回滚不再依赖旧资源后，才可申请删除/归档旧 `history/`、旧 Pages 分支、旧部署或旧 workflow。
- 永不因 UI 退役删除 D1、Worker API 或 MCP；删除生产资源需独立批准与可恢复方案。
