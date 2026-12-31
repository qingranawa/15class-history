# 安全活动辅助通知：隔离基础设施，尚未批准启用

本通知只用于提醒已成功发生的账户安全变更；不作为登录、恢复凭据或身份确认。未变更既有账户 ID、密码策略、权限和会话失效机制。已完成操作不会因为通知队列写入失败而被错误报告失败。

迁移 `worker/migration-auth-security-notices.sql` 应在 `migration-auth-core.sql` 和 `migration-auth-email.sql` 后仅追加执行。它为已验证邮箱登记不透明随机版本；修改、重新验证、删除均使此前待发通知失效，迁移自身不创建待发事件。现有邮箱、账户和安全事件不改写。

专用通知配置全部缺省关闭，不能沿用招募或 OTP 发件授权：

- `AUTH_SECURITY_NOTICE_ENABLED=true`：正式批准通知功能。
- `AUTH_SECURITY_NOTICE_DELIVERY_APPROVED=true`：批准具体通知发件及收件范围。
- `AUTH_SECURITY_NOTICE_DISPATCH_APPROVED=true`：有可靠调度、运维和保留安排后独立批准。
- `AUTH_SECURITY_NOTICE_ACCOUNT_ID`、`AUTH_SECURITY_NOTICE_TOKEN`、`AUTH_SECURITY_NOTICE_FROM`：专用经验证的通知发送配置，秘密仅平台安全存储。

当前没有任何生产定时器或公开调度入口调用 dispatcher；缺调度批准时既不发送也不积累。待确认具体运行平台、正式发件及真实收件能力，独立验证后再启用；不将队列服务受理误称已经送达收件箱。通知队列仅持久化事件、当前邮箱版本和状态，无邮箱明文、通知正文、IP、密钥或凭据。本人现有安全活动 API 可附加 `noticeStatus`，状态为 `pending`、`sending`、`accepted`、`retry`、`failed`、`unknown`、`cancelled`。仅本人有权查阅，未登记通知保持原有响应。

发送之前重核有效账户、当前验证邮箱、版本、配置及允许事件类型。投递中的邮箱并发变更无法撤销外部已发请求，因此不声称端到端强事务。确定的限流拒绝最多三次尝试，其他明确拒绝不重试，网络异常/响应含义不明/中断后状态不明均不自动重发。发送服务仅回传结构化受理状态；外部原始响应不存储。已批准调度执行时，待发事件超过24小时取消，终态30日清理；关闭期间的实际数据清理流程仍需正式运维验收。

仅允许成功密码变更/重置、验证邮箱变更、通行密钥添加/撤销、TOTP启停或恢复、恢复码使用/更新及第三方账户关联/解除。文案仅动作类别、UTC时间和官网地址，无个人身份、设备、IP或OTP等敏感信息。普通登录与重新认证不触发邮件；此候选没有声称具备异常登录识别、收件箱到达检测或跨设备实际验证。

验证执行 `node --test tests/api-auth-security-notices.test.mjs`；独立内存 SQLite/D1 合成账户和伪造发送服务响应，不发送真实邮件。实际 Cloudflare 接收、生产定时器、外部投递和正式保留策略均尚未验证，不能上线启用。
