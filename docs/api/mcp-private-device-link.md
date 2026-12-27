# MCP 私有账户连接与敏感操作

## 双重身份边界

网站 JWT 登录会话核验班史账户；连接授权不能由模型参数中的用户 ID、角色或访问等级决定。MCP 适配器必须另外验证调用者身份，设备连接结果仅可绑定到可信平台调用者的隔离存储，不得回退到共享班史 Bearer，也不得用未验证的 HTTP 身份头作为唯一认证证明。生产需要配置随机、至少 32 字节的 `MCP_LINK_CLIENT_SECRET`，仅限网站与适配器后端使用，禁止进入工具参数、输出、浏览器、日志或版本库。

## 设备连接

1. 适配器 POST `/api/mcp/device/init`，专用 Bearer 鉴权，JSON `scopes` 和 `expires_in_seconds`（300–2592000 秒），得到随机 `user_code`、私有 `device_secret`、Unix 秒 `expires_at`、公开网站 `verification_uri`。有效 600 秒。不得将 device_secret 返回模型。
2. 用户访问 `/account?mcp_link=...`，独立登录网站、核对权限范围并显式确认。网站调用 GET、POST `/api/mcp/device/{user_code}`（POST 仅 `{"approve":true}`）。JWT 当前账户决定批准人；插件令牌不能批准。已批准或过期链接不可再次批准。
3. 适配器 POST `/api/mcp/device/poll`，专用 Bearer 与 `user_code,device_secret`。202 为 pending；200 authorized 提供 `id,token,scopes,expires_at,user_id`。401 表示设备或客户端无效，410 表示过期或消费。事务内单次交换，原数据库凭证仅保留散列；已消费无法重发原 token。网络断开时重新发起，不回退共享凭证。每次调用仍按网站最新用户角色、等级及资源规则审核。用户可在 `/account?mcp_link=manage` 撤销本人凭证。

读取权限申请 read-only；写入另行明确同意。设备连接不授予账号注册密码、密码修改、名册写入 scope。所有普通插件 Bearer 也不得直达这些敏感接口。旧角色兼容 scopes 仍受实际路由限制。

## 私有交互入口

- 名册管理、身份撤销和人物归属核验：`/admin?tab=roster`，网站 JWT 与现行访问规则，不通过模型传入真实姓名、考号或激活凭据。
- 名册普通工具仅 `GET /api/roster/meta` 或 `GET /api/roster/summary`（聚合，不含个人条目）；未授权角色拒绝。
- 账户/密码/本人激活及凭证撤销：`/account`，独立网站 JWT；账号管理：`/admin?tab=users`。网站原有业务数据不改变，插件账号列表不返回原始考号，仅回传认证布尔值；历史自由文本日志详情仅网站私有会话可见。
- 审计保留身份与操作历史，不将可枚举的考号摘要暴露给模型。已归档列传不允许通过名册身份关联恢复。

## 发布顺序与验证

先在合成隔离环境应用 `migration-roster-management-safety.sql`、`migration-mcp-device-links.sql` 和本轮列传归档迁移；验证旧 schema 兼容并备份原记录。适配器先切换敏感操作为网站私有链接并禁用共享凭证回退，配置专用后端密钥，随后部署网站 API 和配对 UI，启用连接注册仅在可信调用者检验通过后。后端未配置密钥时拒绝设备注册/轮询；无法核实平台身份时禁止分发已绑定凭证。生产 smoke 不读取或写入真实名册、凭证或学生信息；实际用户自行登录确认属于正式授权，而不是构造测试证据。
