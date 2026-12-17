---
last_updated: 2026-12-17
status: sec-01-02-mitigated-sec-03-open
---

# React 迁移前置安全整改登记

本文件将迁移准备和第二阶段只读调查发现的问题登记为独立安全事项。它们不属于 React UI 改造，也不授权更改生产绑定、Worker/API、Pages 设置或数据库。证据来自当前仓库及 2026-12-12 Cloudflare 只读元数据核查；没有复制密钥值或生产数据。

**阶段要求：**这些事项须由相应负责人认领并给出结论，作为第二阶段退出时的确认门槛。需要实际整改时，先建立独立变更并取得对应授权；未确认前不得开展相关受限 API 集成或生产切换。以下 P1 为基于现有证据的待复核优先级，不代表已证实发生利用或数据泄露。

## 2026-12-17 接管复核更新

- **已整改（2026-12-17 用户明确批准后）**：Worker `15class-history-worker` 的 `JWT_SECRET` 已轮换为 `secret_text`（新随机值在 Cloudflare API 执行进程内生成，未进入仓库/日志/本文件）；`CORS_ORIGIN` 已由 `*` 收紧为 `https://history.qingran.vip`；`DB` 仍绑定生产 D1 `15class-history-db`。
- **Pages 主项目 `15class-history`**：production 与 preview 环境的 `JWT_SECRET` 均已轮换并存储为 `secret_text`，`CORS_ORIGIN` 均为 `plain_text("https://history.qingran.vip")`；D1 绑定与 compatibility flags 保持。preview 自动部署已禁用，但 preview 环境 D1 仍指向生产库，若将来启用 preview 必须改为独立隔离 D1。
- **仓库**：`worker/wrangler.toml` 已删除明文 `JWT_SECRET`（改为 Worker secret 管理注释）、`CORS_ORIGIN` 固定规范来源（commit `4282e92`，随 PR #27 合入 main `279b002…`）。旧值仍存在于 Git 历史，但因生产/预览密钥已轮换而失效；**不得恢复或重新使用旧值**。
- **Pages 自动部署与旧构建**：合并后仍出现 Git 触发的旧 production 排队构建 `81e03c2b…` 与若干 idle preview；已将 source config 设置为 `deployments_enabled=false`、`production_deployments_enabled=false`、`preview_deployment_setting=none`，并删除 idle 旧 production 构建 `81e03c2b…`、`0afbef80…`，防止旧 `history/` 自动覆盖。旧成功部署 `7bff9696…` 未删除。
- **生产部署**：用户批准后由已扫描的 `frontend/dist`（73 文件、Node v24.24.0、source commit `279b002…`）与同源 Pages Functions 经 Cloudflare Pages 直传创建 production 部署 `0162a167-1d38-43e2-b275-91f53101c3e7`；三个生产域名均实测返回 React；72/72 非 HTML 资源 SHA-256 一致，HTML 仅平台注入差异。Git 自动部署已关闭，后续须按运行手册显式上传已扫描产物。
- 新独立预览项目 `15class-history-react-preview` 仅 preview 环境绑定预览 D1 `0f700a1d…` 与 `JWT_SECRET=secret_text`；隔离演练用临时合成账户已撤销/清理。生产回滚演练已实际执行并恢复 React；旧版 `history/`、旧部署 `7bff9696…` 仍保留。
- **SEC-01（JWT/CORS）**：用户批准并已执行上述轮换/CORS/仓库整改，旧的明文密钥失效，残余治理建议为启用 main 保护（未启用）；不再以原配置作为生产阻断。
- **SEC-02（Pages 发布门禁）**：生产切换已使用严格扫描过的 React 制品与同源 Functions 直传，Git 自动发布已禁用、旧排队 production 构建已移除；历史配置中 build destination 仍为 `history`，但自动部署关闭后不再触发，后续发布必须走手册中的显式已扫描制品流程。
- **SEC-03（素材状态权限语义）仍待业务负责人确认（OPEN）**；本次未修改 `functions/`、`worker/src/` 或数据库 schema，不能据迁移验收将其关闭。
- 仍有外部验收阻塞：GitHub Actions 0 runner/账户额度、真实最低版本浏览器/Safari/真机、线上 MCP 维护人确认；详见接管审计与阶段验收报告。

| ID / 优先级                                        | 独立事项与证据                                                                                                                                                                                                                                                                                                                                           | 影响和责任人确认                                                                                                                                                                               | 处置门槛                                                                                                                                                                                                            |
| -------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **SEC-01 · P1**<br>JWT secret 与 CORS 配置         | `worker/wrangler.toml:11-13` 跟踪 `JWT_SECRET` 和 `CORS_ORIGIN` 配置，值不在此文档复制。Cloudflare Worker 及 Pages preview/production 只读元数据均将 JWT/CORS 变量标记为 `plain_text`，三个环境的 CORS 值为 `*`。服务端 CORS 回退见 `worker/src/index.js:17,68` 和 `worker/src/utils.js:37,45`。                                                         | Worker/账户安全负责人确认仓库内 JWT 是否曾作为有效签名密钥、实际绑定覆盖范围、轮换需求/窗口，以及每个环境应允许的来源。通配符的真实风险还需结合认证凭据传输方式评估。                          | 在受限 API 接入前记录决定；如 secret 真实有效或配置不符合安全要求，单独授权后轮换/迁移到 Cloudflare secret binding、设置精确 CORS allowlist，并验证 Worker 与 Pages Functions。未获得授权前不更改环境变量、不部署。 |
| **SEC-02 · P1**<br>Pages 可能绕过 release 安全门禁 | Cloudflare Pages 项目只读元数据：production branch `main`、output directory `history`、build command 为空；最新成功 production deployment 对应 `main@a43eafc`。仓库 release 流程 `scripts/build-pages.mjs` 将输出写到 `dist/release`，替换静态 `data.js` 并运行产物检查。当前没有证据证明 Pages 实际上传内容来自该 release 目录或经过等价 scanner/审批。 | Pages 发布负责人核实真实 build source、上传目录、是否清理静态 archive、发布文件清单/hash、扫描结果、生产审批责任人和回滚操作人。现有元数据不能证明部署内容已绕过门禁，也不能证明门禁实际运行。 | 在任何 React 预览/生产切换前提供可复核的 release 来源和安全门禁证据；若当前配置直接上传 `history`，另行授权后修正构建/发布设置并在独立预览验证。本 PR 不修改 Pages 配置、不触发部署。                               |
| **SEC-03 · P1**<br>素材状态字段权限边界            | `worker/src/routes/materials.js:71-109` 的本人素材更新路由读取 `body.status`，接受 `submitted/organized/in_use/archived` 并写入；`115-120` 的 MaterialCollector 检查位于单独的 decision 路由。该实现显示 owner 更新路径能够提交状态，但产品政策是否允许尚未确认。                                                                                        | 班史素材/编纂负责人确认提交者是否可将本人素材改成 `organized`、`in_use` 或 `archived`，以及这些状态的业务责任边界。此记录是需要核对的权限语义，不宣称已证实越权事件。                          | 在投稿/素材管理工作流迁移前记录政策结论。若不允许 owner 改状态，须单独授权修改 Worker 与 Pages Functions 两份实现、补充 API 权限测试并保持契约一致；不得只在 React 界面隐藏字段。                                   |

## 优先级与进展记录

- **P1**：在相关受限 API 集成、Stage 2 退出确认或生产发布之前，需负责人审阅证据、明确决策和责任人；若需要技术整改，设置独立审批和变更路径。P1 不表示本 PR 获准实施这些整改。
- 所有事项当前状态：`open-owner-review-required`。负责人姓名、决定、时间及关联整改 PR/issue 仍待补充。
- 阶段退出时，若仍有 P1 事项未决，须明确保持第二阶段待验收，并将其列为相关后续阶段/发布的阻断项；不通过忽略风险或以 React 前端校验替代后端权限来关闭。
