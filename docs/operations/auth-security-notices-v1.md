# 安全活动辅助通知：隔离基础设施，尚未批准启用

本通知只用于提醒已成功发生的账户安全变更；不作为登录、恢复凭据或身份确认。未变更既有账户 ID、密码策略、权限和会话失效机制。已完成操作不会因为通知队列写入失败而被错误报告失败。

迁移 `worker/migration-auth-security-notices.sql` 应在 `migration-auth-core.sql` 和 `migration-auth-email.sql` 后仅追加执行。它为已验证邮箱登记不透明随机版本；修改、重新验证、删除均使此前待发通知失效，迁移自身不创建待发事件。现有邮箱、账户和安全事件不改写。

专用通知配置全部缺省关闭，不能沿用招募或 OTP 发件授权：

- `AUTH_SECURITY_NOTICE_ENABLED=true`：正式批准通知功能。
- `AUTH_SECURITY_NOTICE_DELIVERY_APPROVED=true`：批准具体通知发件及收件范围。
- `AUTH_SECURITY_NOTICE_DISPATCH_APPROVED=true`：独立批准具体可靠调度及运维安排。
- `AUTH_SECURITY_NOTICE_DELIVERY_BATCH`：每次正式批准启用或变更投递政策必须使用全新、不可复用的32位小写十六进制批次。队列版本列绑定邮箱验证版本与该批准批次，两者必须同时匹配；旧格式或旧批次不发送。程序不能凭空观测两次执行之间未留下证据的开关历史，因此不得沿用已经停用的批次；重新启用前需确认停用维护、全新批次及运营授权。
- `AUTH_SECURITY_NOTICE_MAINTENANCE_APPROVED=true`：独立批准队列维护，不授予投递权限，即使通知停用仍可取消未发事项。
- `AUTH_SECURITY_NOTICE_RETENTION_APPROVED=true` 与 `AUTH_SECURITY_NOTICE_RETENTION_DAYS`（1–30的明确整数）：独立批准已结束队列保留期；任一缺失或不合规不自动删除。具体生产天数必须另行批准。
- `AUTH_SECURITY_NOTICE_ACCOUNT_ID`、`AUTH_SECURITY_NOTICE_TOKEN`、`AUTH_SECURITY_NOTICE_FROM`：专用经验证的通知发送配置，秘密仅平台安全存储。

现有独立 Worker scheduled 内部提供分离的、默认关闭的维护与投递 waitUntil；没有新增或启用生产定时器，没有公开调度入口。缺调度/发件/批次批准时既不发送也不积累；缺维护批准时不维护，Pages 没有同等可靠定时能力。待确认具体运行平台、正式发件及真实收件能力，独立验证后再启用；不将队列服务受理误称已经送达收件箱。通知队列仅持久化事件、当前邮箱版本和状态，无邮箱明文、通知正文、IP、密钥或凭据。本人现有安全活动 API 可附加 `noticeStatus`，状态为 `pending`、`sending`、`accepted`、`retry`、`failed`、`unknown`、`cancelled`。仅本人有权查阅，未登记通知保持原有响应。

发送之前重核有效账户、当前验证邮箱、版本、配置及允许事件类型。投递中的邮箱并发变更无法撤销外部已发请求，因此不声称端到端强事务。确定的限流拒绝最多三次尝试，其他明确拒绝不重试，网络异常/响应含义不明/中断后状态不明均不自动重发。发送服务仅回传结构化受理状态；外部原始响应不存储。派发独立拒绝超过24小时的待发事件，获批维护才将其取消；停用时获批维护取消所有 pending/retry，旧批准批次不发送。滞留 sending 只转 unknown。仅当维护和保留期双重批准且保留期有效，才按终态更新时间清除过期通知队列，不触安全事件、账户或凭据。正式定时频率、关闭期间维护及保留制度仍需运营验收。

仅允许成功密码变更/重置、验证邮箱变更、通行密钥添加/撤销、TOTP启停或恢复、恢复码使用/更新及第三方账户关联/解除。文案仅动作类别、UTC时间和官网地址，无个人身份、设备、IP或OTP等敏感信息。普通登录与重新认证不触发邮件；此候选没有声称具备异常登录识别、收件箱到达检测或跨设备实际验证。

验证执行 `node --test tests/api-auth-security-notices.test.mjs`；独立内存 SQLite/D1 合成账户和伪造发送服务响应，不发送真实邮件。实际 Cloudflare 接收、生产定时器、外部投递和正式保留策略均尚未验证，不能上线启用。
