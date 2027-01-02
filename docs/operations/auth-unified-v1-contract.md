# 统一身份认证与账户安全 V1 架构契约

基线：700d96de9a5cd0c3ae33692b6637a79373965f5d。状态：隔离实现候选；未经负责人最终发布批准不得合并、部署或操作生产数据。

## 选择与依据

- 保留现有整数 users.id、用户名/密码、班级名册、角色、访问级别、封禁、历史及 MCP 授权。现有服务使用 PBKDF2、24h JWT、session_epoch、撤销表，Pages Functions 和 Worker 同源。
- SimpleWebAuthn 官方 [项目](https://github.com/MasterKale/SimpleWebAuthn)、[发行](https://github.com/MasterKale/SimpleWebAuthn/releases)、[安全公告](https://github.com/MasterKale/SimpleWebAuthn/security/advisories)，MIT，支持 Workers 和 Node LTS；候选 v14.2.1 需实际 registry、安全锁定和运行验证。
- Better Auth MIT，原生 D1 [设计](https://better-auth.com/blog/1-5)、[Cloudflare Guide](https://better-auth.com/docs/guides/cloudflare)、[插件](https://better-auth.com/docs/plugins)、[安全公告](https://github.com/better-auth/better-auth/security/advisories)。完整能力丰富，但现有 users 无邮箱且整数 PK，直接替换带来身份重复、插件策略不一致和迁移风险。作为隔离 POC 备选；本期不直接接管既有身份。
- [Auth.js D1](https://authjs.dev/getting-started/adapters/d1) 默认建 users 等表且前缀不可配置；[Passkey](https://authjs.dev/getting-started/providers/passkey) 官方仍实验性。暂不选。
- [Keycloak](https://www.keycloak.org/server/containers) 独立 JVM/容器身份服务；[Ory Kratos](https://github.com/ory/kratos/blob/master/README.md) Apache-2.0、独立 SQL 服务且生产支持条件；[ZITADEL](https://zitadel.com/docs/self-hosting/manage/requirements) 独立 PostgreSQL/容器、[AGPLv3 社区版](https://zitadel.com/self-hosted)。对现有 Pages+D1 规模增加成本、运维与迁移风险。
- TOTP 候选 otplib v13 WebCrypto，OIDC 候选 openid-client v6，Turnstile 官方服务端 Siteverify；由各线核稳定补丁、许可和运行兼容，集中锁定。不可自造密码学协议。
- [NIST SP 800-63B-4](https://pages.nist.gov/800-63-4/sp800-63b.html) 邮箱不视为 OOB 认证器，也不作为 MFA 或高权限认证；TOTP 不是抗钓鱼。结合 WebAuthn/FIDO2、RFC6238、OWASP ASVS、OAuth Security BCP、WCAG 2.2 AA 验收，不宣称正式认证等级。现有密码六位下限仅旧账户兼容，安全升级设计需新密码至少15字符（单因素）、允许至少64字符、弱密码阻止、版本化 KDF 与验证后迁移，不强制旧账户重注册。
- Cloudflare 邮件：既有验证收件人投递不等于任意用户邮箱 OTP；免费计划收件限制与正式授权需确认（[Email Service](https://developers.cloudflare.com/email-service/)）。不得绑卡、假称已启用或发送真实用户 OTP。第三方凭据与回调未配置时关闭对应能力。

## 中央作用域/接口

Dot5 独占 worker/src/auth/session-policy.js、session-store.js、transactions.js、security-events.js 及 Pages 镜像；拥有现有 index/middleware/utils/routes/auth/plugin-credentials 以及 frontend/session/*、共享 API adapter。暴露私有服务（输入细节以各线协调实现为准）：

- completeVerifiedAuthentication(env,request,{userId,method,verifiedAt,userVerified,transactionId,purpose})：仅由服务端验证器调用，读取实时用户/角色/epoch/策略，唯一业务会话发放点。
- requireRecentAuthentication(request,env,purpose)：当前交互会话、已确认认证方法、用途和时间；未满足返回 REAUTH_REQUIRED，不自行放行。
- createAuthTransaction(env,input)、consumeAuthTransaction(env,input)：高熵、单用途、短效、持久化、原子消费，绑定用户/会话/认证目的。
- recordSecurityEvent(env,event)、getAuthCapabilities(env)。
- HTTP AuthOutcome:
  - authenticated: {status:'authenticated',user:{id:number,username,role,accessLevel},session:{id,authenticatedAt,expiresAt,methods,assurance},redirectTo?}
  - requires_factor or requires_enrollment: {status,transactionId,methods,expiresAt}，无任何业务会话凭据。
- 浏览器采用 host-only Secure HttpOnly SameSite=Lax cookie + strict same-origin/CSRF 检查；不在 JSON 暴露新 session secret，不持久化挑战/OTP/恢复码。旧 JWT 仅限原 24h 和原权限，不能近期确认或敏感操作，启用 MFA 等更高策略后拒绝旧令牌绕过。现 users.session_epoch 不删除。认证失败/撤销/禁用不访问业务资源。
- MCP hpc_、public OAuth grant、device link 属独立授权域，不是人类交互认证。保持原 scope、权限实时检查及撤销；不能以 MCP credential 满足近期确认，创建/升级授权需交互强认证。

## HTTP 路由

统一前缀 /api/auth，时间为 Unix 秒，异常 {error,code,requestId?,retryAfter?,reauthMethods?}。状态 401 未认证/不足，403 禁止或未配置，409 状态冲突，429 限流；普通写入 {ok:true}，新增可 201。

- GET /capabilities -> {passkey,totp,emailOtp,turnstile:{enabled,siteKey?},socialProviders:('apple'|'google'|'microsoft'|'github')[],recovery}：实际可用性，不是假开关。totp 表示新登记可用；recovery 表示独立配置的普通账户受限恢复能力，具体资格仍由当前已登记TOTP、密码验证、一次性恢复码及服务端策略决定。停新登记不得停既有验证；已有强凭据后须保留全局入口和必要密钥，全局硬停失败关闭、只能受控前向恢复。
- GET /security -> {password:{configured},email:{masked,verified},mfa:{totpEnabled,passkeyCount,recoveryCodesRemaining},policy:{requiredMethods,enrollmentRequired},session:{id,assurance,methods,authenticatedAt,expiresAt},available:Capabilities}.
- POST /reauth/start {purpose} -> {transactionId,methods,expiresAt}; POST /reauth/verify {transactionId,method,proof} -> {ok:true,expiresAt}。重新认证不生成额外业务会话；作用域绑定并重新提交原请求。
- GET /passkeys -> {items:[{id,name,createdAt,lastUsedAt,deviceType:'singleDevice'|'multiDevice',backedUp,transports}]}; POST /passkeys/register/options {name} -> {transactionId,options,expiresAt}; POST /passkeys/register/verify {transactionId,response} -> {ok:true,item}; POST /passkeys/login/options {username?} -> {transactionId,options,expiresAt}; POST /passkeys/login/verify {transactionId,response} -> AuthOutcome; PUT /passkeys/:id {name}; DELETE /passkeys/:id. Canonical RP history.qingran.vip；备域不共用 RP 或 cookie。新增/撤销/改名需交互与近期强验证；最后可用认证方式保留。
- POST /mfa/totp/setup -> {transactionId,otpAuthUri,manualKey,expiresAt}; POST /mfa/totp/enable {transactionId,code} -> {ok:true,recoveryCodes}; POST /mfa/totp/verify {transactionId,code}->AuthOutcome; DELETE /mfa/totp; POST /mfa/recovery/regenerate -> {recoveryCodes}; POST /mfa/recovery/verify {transactionId,code}->AuthOutcome；密钥/恢复码仅在用户主动登记/生成时返回一次，不落日志。
- POST /email/send {purpose:'sign_in'|'verify'|'change_old'|'change_new'|'reset_password'|'recover'|'confirm',email?,transactionId?,turnstileToken?} -> {ok:true,transactionId,expiresAt}; 匿名统一防枚举；POST /email/verify {transactionId,code}->AuthOutcome 或用途证明 {ok:true,transactionId,expiresAt}; POST /email/change {transactionId}; POST /email/password-reset {transactionId,newPassword}. 邮箱低保证且不能越过已启用 MFA；恢复须独立安全策略。
- GET /social/:provider/start?intent=sign_in|link、GET /social/:provider/callback；绑定回调、issuer+sub 与本地安全重定向；不自动按邮箱关联或开新账户；GET /social/accounts -> {items:[{id,provider,displayLabel,linkedAt,lastUsedAt}]}; DELETE /social/accounts/:id.
- GET /sessions -> {items:[{id,current,createdAt,lastSeenAt,expiresAt,methods,assurance,deviceLabel}],legacySessionNotice?}; DELETE /sessions/:id; POST /sessions/revoke-others; POST /sessions/logout.
- GET /trusted-devices -> {items:[{id,name,createdAt,lastUsedAt,expiresAt}]}; POST /trusted-devices {name}; DELETE /trusted-devices/:id. 可信设备仅已有强验证后登记，不替代管理员 UV/passkey 敏感操作。
- GET /security-events?cursor=...&limit=... -> {items:[{id,kind,createdAt,deviceLabel,result,method,methods}],nextCursor}。仅本人记录和本人关联会话；默认20、上限100，按时间与事件ID稳定分页。`method`为事件实际记录的方式；`methods`仅登录成功时来自所属真实会话；设备标识为登录时浏览器自报的粗粒度系统/浏览器组合，无可靠标识时为null，不推断位置、硬件型号或设备认证。已完成事件标识success，登记启动为pending，其他未经确认的事件为recorded，不伪造失败或成功。
- 当前有效中央交互式会话在敏感账户动作发生前缺乏指定用途证明时返回结构化REAUTH_REQUIRED与purpose。客户端只续接一次原先已明确发起的、尚未执行的非秘密操作；旧会话须重新登录，网络未知结果不得自动重放。修改密码在身份确认后进入表单，过期时清除未保存秘密重新输入。应用授权仍保留独立明确的最终决定。认证方法由服务端实际可用策略和正式RP确定，别名域不提供不可执行的通行密钥方式；可信设备仍需实际强认证登录，不把近期确认冒充已获强登录。
- 原 /login、/register、/password、/me、/roster/* 等保持兼容，禁止旧入口绕过策略；真实账户/权限仅服务器确认。

## 迁移及所有权

1. Dot5 migration-auth-core.sql：auth_sessions(id,user_id FK,token_hash UNIQUE,epoch,methods,assurance,authenticated_at,last_seen_at,expires_at,idle_expires_at,revoked_at,device_label,created_at); auth_transactions(id,user_id nullable FK,purpose,method,session_id nullable FK,context 如必要最小加密数据,created_at,expires_at,consumed_at,attempts); auth_security_events(id,user_id FK,kind,result,time,device_label); auth_trusted_devices(id,user_id FK,secret_hash UNIQUE,created_at,expires_at,last_used_at,revoked_at,label).
2. Dot2 auth/passkeys.js、migration-auth-passkeys.sql 与专项测试：auth_passkeys(id,user_id FK,credential_id UNIQUE,public_key,sign_count,device_type,backed_up,transports,name,created_at,last_used_at,revoked_at).
3. Dot3 auth/factors.js、migration-auth-factors.sql：auth_totp(user_id FK UNIQUE,encrypted_secret,key_version,enabled_at,last_verified_step,revoked_at); auth_recovery_codes(id,user_id FK,code_hash UNIQUE,created_at,consumed_at).
4. Dot3 auth/email.js、migration-auth-email.sql：auth_emails(user_id FK UNIQUE,normalized_email UNIQUE,verified_at); auth_email_challenges(transaction_id,purpose,keyed_code_digest,expires_at,attempts,consumed_at). 不回填未经证实邮箱。
5. Dot3 auth/social.js、migration-auth-social.sql：auth_social_accounts(id,user_id FK,provider,issuer,subject,display_label,linked_at,last_used_at,revoked_at,UNIQUE(issuer,subject)). 不保留不必要的 provider token。
6. Dot4 frontend/features/account/LoginPage、PublicLoginPage、AccountPage、新增 security/*、必要 scoped CSS 及专项UI验收；复用现有组件、布局和重定向。共享 API/session 由Dot5。
7. Dot1 独占根/worker/frontend 集成依赖锁、总 schema、迁移注册、Pages/Worker 镜像和候选 PR。Dot6 独立验收，业务代码不可自行修改。

实际 D1 batch 原子性、唯一约束、并发消费保证必须测；使用合成数据库，禁止真实用户凭据/资料入日志、测试、公开仓库。先新增表再部署兼容代码，所有入口以实际配置默认关闭，随后试点与正式强化另批；兼容演练确保原 ID、绑定、权限、封禁、历史、MCP 关系不变。备份与回滚均须生产明确授权。回滚可停新入口/注册，但必须继续执行已启用强策略；撤销必要新会话并保留表与凭据，不 drop 或恢复旧快照覆盖新写入。无有效强策略回滚方案则阻断发布。

## 验收

独立 Dot6 依据正式规范与实际隔离环境核验身份兼容、角色和MCP不降级、各认证方式策略一致性、凭据生命周期、会话逐个/全局撤销、验证码用途时效与限流、强认证及恢复、跨浏览器/移动、匿名错误防枚举、前后端安全、供应链和严格四项 CI。合成浏览器的虚拟认证器可验证协议，Apple iCloud/Windows Hello/硬件、安全密钥以及物理跨设备 QR 不等同合成证据，缺环境单列未验证。生产上线前需真实配置证据与最终负责人批准。

共享规范：仓库 AGENTS.md 已读取，Cloud Dot 的 .agents 为空、~/.agents 不存在，未虚构其内容。此文目前仅契约，具体实现与隔离实测结果后续记录。
