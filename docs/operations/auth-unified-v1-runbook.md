# 统一认证 V1 增量迁移及回退手册（候选）

生产未获此文批准，须单独审批。先核签名、现有四项CI、独立安全报告、Pages/Worker相同源版本；确认隔离合成数据迁移。真实备份及生产迁移另行明确授权，禁止真实资料/密码/秘密入Git、测试或公开日志。

依次执行 `migration-auth-core.sql`、`migration-auth-passkeys.sql`、`migration-auth-factors.sql`、`migration-auth-email.sql`、`migration-auth-social.sql`、`migration-auth-password-blocklist.sql`、`migration-auth-security-notices.sql`；逐步验收旧数据/ID/名册/访问权限/封禁/历史/MCP关系不变、结构一致、FK检查及幂等性。`auth_policy_migrated` 仅默认关闭，不在DDL直接启用。先兼容代码部署，再试点，默认新入口关闭；真实启用凭据及强制职员政策必须单独批准并保障恢复。生产实际计划及私有密码服务容量未确认，实际邮件/第三方配置等都是上线条件。

核心开关 `AUTH_UNIFIED_ENABLED`、`AUTH_POLICY_ENFORCEMENT_ENABLED` 与持久化策略标记遵循实际源码；任何新凭据/强策略启用后，停止新入口不得撤销必要验证/解密配置、强认证保护或持久标记。停止新TOTP登记只关闭 AUTH_TOTP_ENABLED；既有验证和已批准的独立恢复流程仍需 AUTH_UNIFIED_ENABLED、原必要密钥。全局硬停仍失败关闭，可能阻断已登记账户；只能受控前向恢复，不得降低认证强度。`AUTH_REQUIRE_STAFF_STRONG_AUTH`、`AUTH_STAFF_ENROLLMENT_ALLOWED`，通行密钥主域 `AUTH_PASSKEY_ENABLED`，Turnstile site key/secret/host 与 `AUTH_LOGIN_TURNSTILE_REQUIRED`/`AUTH_REGISTER_TURNSTILE_REQUIRED` 必须配置真实有效。其余因素配置见负责Dot文档。Cloudflare免费邮件只能在实际批准的收件能力范围内，禁止绑卡或默认复用别的权限token。

回退必须保留已登记凭据和保护，不可让旧JWT/邮箱低强绕过。只在尚未写新业务数据的隔离事务验证回滚；生产已写新凭据后不得恢复旧快照覆盖新安全信息或删除表。关闭故障新登记、保留已有验证器，必要时撤销受影响会话并按正式恢复渠道处置。不能证明不降级回退则阻断发布。用户相关生产配置及部署需另外授权。

密码预算专门准入：`AUTH_PASSWORD_KDF_APPROVED` 默认 false，并且必须有实际内部 `PASSWORD_KDF` Durable Object 绑定才能允许新统一密码写入。旧站现有 PBKDF2 凭据继续通过原校验器正常登录；新统一凭据使用候选私有原生 scrypt 服务及版本化格式。原生 WebCrypto 600k PBKDF2 在实际隔离云端因平台迭代上限被拒绝；替代方案仅在固定合成输入的隔离 DO 单次测试成功，CPU 266ms，不能推断生产共享内存、有限并发下容量或 FIPS/NIST 认证。`worker/wrangler.kdf.toml` 是不公开的独立候选配置，没有绑定正式站点或部署，必须经明确生产授权并核对实际资源额度与两个正式调用入口后才可启用。候选服务不向外部传输、记录或持久化密码。关闭新写入审批不得删除已经发行的新格式的私有验证能力；一旦新格式或强因素投入使用，保留持久化策略标记、原保护和内部绑定，禁止回滚到不能验证新凭据的旧代码或恢复旧快照覆盖新写入。如服务不可用，已有旧格式的正常校验继续；新格式验证、近期确认及新写入应提示暂不可用，不降级或伪造成功。

离线密码阻断必须使用来源有许可、范围适当且经过独立审核的全值常见/受损/项目上下文口令语料。当前候选仅具真实本地查询及版本/完整性检查机制，未导入真实语料；HIBP完整离线规模与现有D1模型不适配。语料版本、许可、范围和查询成本未核验，默认不允许统一新密码写入或重置；不得传出明文或密码摘要，也不将长度/模式基础校验冒称已满足NIST。另需实际CPU预算批准，两个条件缺一不可。

外部密码核验独立受限评估见 [auth-hibp-screening-evaluation](auth-hibp-screening-evaluation.md)。`migration-auth-password-screening-policy.sql` 仅创建默认空表，切勿把迁移视为数据处理授权；在未完成适用隐私条件、各正常密码写入流程和生产运行时验收之前不选定外部模式。
