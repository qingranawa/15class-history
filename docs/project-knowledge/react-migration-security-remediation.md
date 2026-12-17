---
last_updated: 2026-12-17
status: open-owner-review-required
---

# React 迁移前置安全整改登记

本文件将迁移准备和第二阶段只读调查发现的问题登记为独立安全事项。它们不属于 React UI 改造，也不授权更改生产绑定、Worker/API、Pages 设置或数据库。证据来自当前仓库及 2026-12-12 Cloudflare 只读元数据核查；没有复制密钥值或生产数据。

**阶段要求：**这些事项须由相应负责人认领并给出结论，作为第二阶段退出时的确认门槛。需要实际整改时，先建立独立变更并取得对应授权；未确认前不得开展相关受限 API 集成或生产切换。以下 P1 为基于现有证据的待复核优先级，不代表已证实发生利用或数据泄露。

## 2026-12-17 接管复核更新

- Worker `15class-history-worker` 当前绑定：`JWT_SECRET=secret_text`、`CORS_ORIGIN=plain_text` 且实际值为通配符 `*`；主 D1 仍为 `15class-history-db`。本次未改 Worker、D1 或 MCP。
- Pages 主项目 `15class-history`：production 环境为 `JWT_SECRET=secret_text`、`CORS_ORIGIN=plain_text("*")`；preview 环境为 `JWT_SECRET=plain_text`、`CORS_ORIGIN=plain_text("*")`。因此“所有环境 JWT 都是 plain_text”的历史描述已过时，但 preview 环境仍暴露为明文绑定。
- 仓库 `worker/wrangler.toml` 仍在 `[vars]` 跟踪明文 `JWT_SECRET` 与 `CORS_ORIGIN="*"`（本文件不复制密钥值）。无法由只读元数据确认仓库值是否仍等于生产 secret；若有效或曾经有效，必须由密钥负责人评估轮换。修改生产密钥/CORS/绑定需单独明确批准，本次只登记。
- Pages 主项目仍为 output directory `history`、空 build command；main@`5301a0e` 的 production deployment `0afbef80…` 处于 queued/idle；最新成功 production deployment 为 `7bff9696…`（来源 `4575b64…`，旧版前端仍在线）。Git 自动发布路径不能证明经过 React 扫描/发布门禁。
- 新独立预览项目 `15class-history-react-preview` 仅 preview 环境绑定预览 D1 `0f700a1d…` 与 `JWT_SECRET=secret_text`；本次演练使用临时合成账户验证游客/普通用户/Chairperson 边界并已撤销/清理。预览项目不替代生产安全配置决策。
- **SEC-03（素材状态权限语义）仍待业务负责人确认**；本次未修改 `functions/`、`worker/` 或数据库 schema，不能据迁移验收将其关闭。

| ID / 优先级                                        | 独立事项与证据                                                                                                                                                                                                                                                                                                                                           | 影响和责任人确认                                                                                                                                                                               | 处置门槛                                                                                                                                                                                                            |
| -------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **SEC-01 · P1**<br>JWT secret 与 CORS 配置         | `worker/wrangler.toml:11-13` 跟踪 `JWT_SECRET` 和 `CORS_ORIGIN` 配置，值不在此文档复制。Cloudflare Worker 及 Pages preview/production 只读元数据均将 JWT/CORS 变量标记为 `plain_text`，三个环境的 CORS 值为 `*`。服务端 CORS 回退见 `worker/src/index.js:17,68` 和 `worker/src/utils.js:37,45`。                                                         | Worker/账户安全负责人确认仓库内 JWT 是否曾作为有效签名密钥、实际绑定覆盖范围、轮换需求/窗口，以及每个环境应允许的来源。通配符的真实风险还需结合认证凭据传输方式评估。                          | 在受限 API 接入前记录决定；如 secret 真实有效或配置不符合安全要求，单独授权后轮换/迁移到 Cloudflare secret binding、设置精确 CORS allowlist，并验证 Worker 与 Pages Functions。未获得授权前不更改环境变量、不部署。 |
| **SEC-02 · P1**<br>Pages 可能绕过 release 安全门禁 | Cloudflare Pages 项目只读元数据：production branch `main`、output directory `history`、build command 为空；最新成功 production deployment 对应 `main@a43eafc`。仓库 release 流程 `scripts/build-pages.mjs` 将输出写到 `dist/release`，替换静态 `data.js` 并运行产物检查。当前没有证据证明 Pages 实际上传内容来自该 release 目录或经过等价 scanner/审批。 | Pages 发布负责人核实真实 build source、上传目录、是否清理静态 archive、发布文件清单/hash、扫描结果、生产审批责任人和回滚操作人。现有元数据不能证明部署内容已绕过门禁，也不能证明门禁实际运行。 | 在任何 React 预览/生产切换前提供可复核的 release 来源和安全门禁证据；若当前配置直接上传 `history`，另行授权后修正构建/发布设置并在独立预览验证。本 PR 不修改 Pages 配置、不触发部署。                               |
| **SEC-03 · P1**<br>素材状态字段权限边界            | `worker/src/routes/materials.js:71-109` 的本人素材更新路由读取 `body.status`，接受 `submitted/organized/in_use/archived` 并写入；`115-120` 的 MaterialCollector 检查位于单独的 decision 路由。该实现显示 owner 更新路径能够提交状态，但产品政策是否允许尚未确认。                                                                                        | 班史素材/编纂负责人确认提交者是否可将本人素材改成 `organized`、`in_use` 或 `archived`，以及这些状态的业务责任边界。此记录是需要核对的权限语义，不宣称已证实越权事件。                          | 在投稿/素材管理工作流迁移前记录政策结论。若不允许 owner 改状态，须单独授权修改 Worker 与 Pages Functions 两份实现、补充 API 权限测试并保持契约一致；不得只在 React 界面隐藏字段。                                   |

## 优先级与进展记录

- **P1**：在相关受限 API 集成、Stage 2 退出确认或生产发布之前，需负责人审阅证据、明确决策和责任人；若需要技术整改，设置独立审批和变更路径。P1 不表示本 PR 获准实施这些整改。
- 所有事项当前状态：`open-owner-review-required`。负责人姓名、决定、时间及关联整改 PR/issue 仍待补充。
- 阶段退出时，若仍有 P1 事项未决，须明确保持第二阶段待验收，并将其列为相关后续阶段/发布的阻断项；不通过忽略风险或以 React 前端校验替代后端权限来关闭。
