# 公开 Agent MCP 边缘入口验收和故障分流

适用于已经公开发现、仍需站内用户授权的标准 MCP。本文是运维核验与变更决策手册，不是新增接口授权、生产配置变更或自动放行申请。协议与权限边界以[公开 Agent MCP 接口说明](../api/public-agent-mcp.md)为准。

## 入口架构和安全决策

- 保持唯一规范 issuer `https://history.qingran.vip` 与资源 `https://history.qingran.vip/api/mcp/public`。旧站点备用域与 Pages 默认域不得成为第二套 OAuth issuer，不接受另一域的 Cookie/JWT/访问令牌。原生应用的回环例外只适用于客户端回调，不是服务器 Origin 或另一公开入口。
- Free 的 Bot Fight Mode 是整个 zone 的产品，不能用 WAF Custom Rules、Page Rules 的 Skip/Allow/Bypass 创建 path/host 特例；同一 zone 的新子域不会形成例外。IP Access Rules 的先行匹配不能证明共享代理 IP 上的调用者身份。不要按 User-Agent、任意 IP、客户端自报身份、任意 Origin 或通配路径放行；不要为此绑定银行卡、升级付费套餐、公开额外 Worker 入口或扩大 DCR 范围。
- **现有免费架构的推荐路径**：保留已运行的 Free Managed Rules、自动 HTTP DDoS、Browser Integrity Check、常规安全等级，以及现有服务器的精确 OAuth 校验、独立配额和数据范围；不新增 WAF Skip。不需要为回环客户端或 DCR 自动发现再次改区级开关。若 Bot Fight Mode 全域开启，与合法机器客户端存在错误挑战的风险；若全域关闭，其覆盖范围内其他站点同时失去该产品保护，不能宣称“仅 MCP 豁免”。重新开启或关闭区级产品均须独立评估该域所有网站再取得明确批准。
- 已有登录/注册应用层限流改造（PR #83）应按其审查、合并和发布安排落地，不在 MCP 专项重复建设或直接更改 WAF。登录/注册属于站点身份边界，不能仅靠 MCP 的 DCR/OAuth 限流或 Cloudflare 特定 host 的边缘规则来保护；也不可通过 OAuth 绕过网站现有登录策略。
- 如未来证据证实某条 Free Managed Rule 误拦，应先由管理员核对 Security Events 的服务、动作、规则 ID、路径和时间，独立审查修复。仅对可证实的具体误拦规则做负责人批准的最窄处置；不要禁用整个安全阶段，不以 UA/IP 冒充受信客户端。没有相关误拦证据不变更 WAF。

## 当前应用边界

本次候选（相对 `9582111`）的 Pages/Worker 公开 OAuth handler 使用同一实现；metadata 与 DCR 预检可匿名，其他跨源传输仅匹配已登记 Origin，且具体客户端/授权再次校验，不开启 credentialed CORS。授权、令牌、撤销与资源调用使用明确 scope、唯一资源、PKCE S256、精确回调、state 和 issuer；访问令牌最长 15 分钟，单次授权绝对 7 天，有效授权可撤销。未登记客户端、无凭据、错误 Origin 均应拒绝。

DCR 还通过可信 Cloudflare runtime metadata 的连接 IP 短期 HMAC 分桶（不存原始 IP、IPv6 /64 聚合）、回调 Origin/客户端及全局原子 D1 限额、容量和到期清理限制滥用；详见协议说明。不证明客户端身份，不探测回调所有权。禁止用外部 URL 抓取、通配回调、私网探测或取消站内登录来解决互操作性问题。对已获准 Native loopback，仅允许 canonical `http://localhost:<port>/path`、`http://127.0.0.1:<port>/path` 或 `http://[::1]:<port>/path` 的精确固定 URI；不扩展普通 HTTP 地址。仍需同设备、客户端自行监听、用户在站内明确确认。

## 发布前后只读核验

核对 Cloudflare Pages 正式部署 commit、custom domain 与 `PUBLIC_MCP_ISSUER`；生产/preview 不共享真实 OAuth 密钥或真实身份，公开文案以实际构建和配置为准。DCR 需要时核对授权的新增迁移完成及开关状态；关闭开关时 discovery 不应声明登记端点。不要显示生产环境变量值、真实登记清单、用户资料或 token。

在 Node 24 执行：

```sh
node tests/manual/public-mcp-edge-readonly.mjs
```

该脚本只向规范站点发出有限 GET/OPTIONS，从不登录、登记、授权、提交 POST 或自动跟随重定向；不发送任何凭据。若机器网络使用受信 HTTPS 代理，按当地既有授权配置运行；不要关闭 TLS 验证。检查健康、两类 metadata、401 challenge、未登记 Origin 的403、同源及 DCR 预检、no-store/nosniff/no-referrer/deny、无 credentialed CORS；DCR 开关以发现文档为准。失败时输出非零退出码及检查名、HTTP status、challenge 标志，不输出响应正文或身份。它只证实公开入口和拒绝边界，不能证明真实智能体完成授权、回环监听、令牌交换和工具调用；完整流程必须在隔离数据及确切候选构建使用[既有真实 SDK 联调](../api/public-agent-mcp.md)另验。

| 现象                                                                          | 含义与下一步                                                                                                          |
| ----------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| HTML 校验页、`CF-Mitigated: challenge` 或 Security Events 明确 Bot Fight Mode | 真实边缘挑战。记录时间/路径/Ray ID（不记录完整查询或任何 OAuth 参数），按上节评估，不使用 UA/IP 伪装绕过。            |
| MCP 无凭据 401 JSON `invalid_token`、含 Bearer resource metadata              | 正常 OAuth 发现，不是接口违规封锁；继续由兼容客户端按 discovery 发起授权。                                            |
| 403 JSON `invalid_origin` 且无 ACAO                                           | 应用 Origin 边界正常拒绝；客户端核对已登记精确回调和真实来源，禁止改为任意 Origin。                                   |
| OAuth DCR/authorize 返回 `invalid_redirect_uri`                               | 回调不合当前规范，核对真实完整 URI/实际部署版本/客户端类型；不等同 WAF 拦截，也不能盲目扩大地址规则。                 |
| 429                                                                           | 区分应用 JSON 及 Retry-After 与边缘限额；遵守等待期限，不循环重试或换来源。                                           |
| 503                                                                           | 区分明确 JSON 配置错误与代理/链路瞬时故障；备用域拒绝属于规范 issuer 边界。不要把裸 403/503 直接归因 Bot Fight Mode。 |
| 200+metadata 但客户端仍失败                                                   | 只证实发现可用；核查 SDK 实际请求、OAuth回调、真实部署与权限，使用合成隔离验收，不读取用户私有凭证。                  |

故障记录仅保留脱敏的路径、HTTP 状态、Content-Type、challenge 标志、Ray ID（适用时）及时间、候选/部署 SHA、必要的规则 ID；从不收集完整 OAuth code、state、PKCE、请求体或 Cookie。发布回滚优先使用原批准部署及原有 DCR 开关策略；改变开关会停用对应动态授权，因此不能为测试临时切换。

官方依据：[Bot Fight Mode 限制](https://developers.cloudflare.com/bots/get-started/bot-fight-mode/)、[安全功能互操作](https://developers.cloudflare.com/waf/feature-interoperability/)、[请求头说明](https://developers.cloudflare.com/fundamentals/reference/http-headers/)。
