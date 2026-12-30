# 招募受理与邮件服务交接

本模块以 `functions/_lib/routes/recruitment.js` 为唯一权限与数据处理实现；独立 Worker 通过薄封装调用同一代码。此文记录实现及上线前置，不代表招募政策已经发布。

## 功能与数据

- 公开 `GET /api/recruitment`：岗位、公开许可联系方式、实际开放状态、处理说明版本；不返回申请信息或受理邮箱。
- 公开 `POST /api/recruitment/applications`：JSON、UUID v4 `Idempotency-Key`；服务端校验姓名、意向、联系邮箱、理由、选填微信/经历/其他说明及宪章和处理说明确认。首次登记返回 201，同键同内容回放返回 200，不重新通知。新申请编号为 APP-UUID；撤回凭据只返回给申请人。错误不回显提交内容。
- 直接本人在线提交需确认年满 14 周岁。不收集生日、年龄数值、身份证、监护人联系方式；未满 14 周岁仅可通过已实际核验的独立监护同意流程办理。这是个人信息处理要求，不是委员会任职条件。未具备真实批准的监护同意核验、独立确认交付及存储条件时，保持此流程关闭。
- `POST /api/recruitment/withdraw`：申请编号和单独的 64 位十六进制撤回凭据；授权后撤回、立即清空数据库中的姓名、联系方式、理由和备注。已向受理邮箱投递的副本不能自动撤回，须由受理方依已批准的个人信息处理规则删除。
- 管理 `/api/recruitment/admin`：仅站点当前有效主任/常务副主任角色（Chairperson、ExecutiveDeputyChair）、角色在服务端认证。申请查询、编号搜索、分页、详情、审核、配置、邮件失败重试及过期删除；状态更新携带 If-Match 修订号和 UUID 幂等键。审核通过不会改变站点账户授权或替代委员会任免程序。
- 私有 MCP 使用精确且新授予的 `recruitment:read`、`recruitment:review`、`recruitment:configure` scope，同时必须具有相同管理角色。只返回申请编号、岗位、状态、日期、修订号和投递状态等最小元数据；禁止申请人姓名、联系方式、理由、备注、负责人联系方式与受理邮箱，禁止申请撤回、邮件重试和清除。MCP 审核只允许状态，不带备注；岗位配置只允许 1–4 个已知岗位的状态部分更新。既有插件凭据不会自动获得新 scope，匿名公开 MCP 不新增工具。
- 新增六个基础 D1 表：`recruitment_config`、`recruitment_applications`、`recruitment_mail_outbox`、`recruitment_history`、`recruitment_admin_mutations`、`recruitment_rate_limits`。审计及幂等表不复制任何申请正文、联系方式或原始撤回凭据。IP、重复检测及幂等仅使用用途隔离的 HMAC 摘要。
- 设定实际个人信息保存期限后，过期申请从所有读取及邮件路径隔离，并可由主任执行 `POST /api/recruitment/admin/purge-expired` 删除；独立 Worker 的每日 UTC 03:00（北京时间 11:00）调度在清理前核验实际招募配置、正式政策 pin、告知版本/摘要、留存期限批准和密钥，单一留存标志不授权删除。关闭新申请不会阻断仍符合获准政策的到期清理。部署前落实真实有效的定期清除安排（不能仅靠访问触发清除）。开启前审查 D1 备份及邮件副本的保存、删除程序。初次开放不得假定历史配置或同意。

## 邮件机制及上线配置

真实通知采用 Cloudflare Email Sending REST API，只向正式批准且已验证的固定受理邮箱发送申请所需信息，使用纯文本与经过转义的 HTML。数据库提交先于网络投递；即使供应商明确失败，已登记申请不丢失。

Cloudflare [Email Sending REST API](https://developers.cloudflare.com/email-service/api/send-emails/rest-api/) 返回每个收件人的投递结果。仅明确在 delivered 列表中才登记已送达；HTTP 200 不等同于真实收件。排队或网络结果未知标记 pending，查供应商 Activity Log 核实；只有尚未尝试或确定失败的通知可主动重试，不对未知状态盲目重发。投递结果、尝试次数及重试均记录，不向模型泄露邮件内容。发送服务暂未配置时不会宣称邮件送达。

Cloudflare 官方 [2026-11-24 Free Plan 说明](https://developers.cloudflare.com/changelog/post/2026-11-24-email-sending-workers-free/) 确认 Free plan 向已验证目的地址的发送免费。此前实际核验的 Pages 部署未发现招募邮件凭据或发送绑定；此代码不自行提供或启用真实凭据。必须先由账户所有者确认正式受理邮箱及本项目发送域、完成对应验证、批准最小范围 Email Sending: Edit API token。无需默认升级付费、不向任意申请人邮箱发送确认邮件。申请人可凭实际页面受理结果留存编号与撤回凭据。

关键服务器配置（均不进入前端资源；API token 和 HMAC secret 使用服务端 Secret）：

| 名称                               | 用途                                                                            |
| ---------------------------------- | ------------------------------------------------------------------------------- |
| RECRUITMENT_ENABLED                | 默认缺省/false；只有部署、政策和授权验收通过才设置 true                         |
| RECRUITMENT_SECRET                 | 独立随机至少 32 字节密钥，用于去标识限流与密码学凭据；不得打印或上传仓库        |
| RECRUITMENT_MAIL_ACCOUNT_ID        | 获准使用的 Cloudflare 账户 ID                                                   |
| RECRUITMENT_MAIL_TOKEN             | 已获准、最小权限 Email Sending: Edit token                                      |
| RECRUITMENT_MAIL_FROM              | 经过验证且正式批准的发件地址                                                    |
| RECRUITMENT_APPROVED_RECIPIENT     | 经确认并已验证的唯一招募受理地址；必须与私有招募配置完全匹配                    |
| RECRUITMENT_PRIVACY_NOTICE_VERSION | 实际批准的处理说明的明确版本                                                    |
| RECRUITMENT_PRIVACY_NOTICE_SHA256  | 对批准的说明正文 UTF-8 字节计算 SHA-256，小写十六进制；说明内容及版本均独立校验 |
| RECRUITMENT_RETENTION_DAYS         | 实际批准保存天数，1–3650 天；程序范围不是推荐保留期                             |
| RECRUITMENT_RETENTION_APPROVED     | 已批准并落实定期删除及外部副本处置时设 true                                     |
| RECRUITMENT_CONTACTS_APPROVED      | 有经核实的公开同意时设 true，否则保持关闭                                       |
| RECRUITMENT_CONTACTS_SHA256        | 已批准的整个联系人配置规范 JSON 的 SHA-256；修改后原公开许可失效                |

正式开放还要求后台请求开放、至少一个岗位为 recruiting。后台的 requested_open 只代表管理设置；公开 open 是所有安全门禁的实际联合结果。岗位详情及招募状态可由有权管理者调整，但不会自行新增职务、任免权力或组织制度。权限声明依据编纂宪章第二十二至二十五条，正式任职条件和具体招募安排仍以有效制度为准。

访客咨询、正式岗位申请、负责人联系方式是独立入口。联系人未同意公开时不显示个人联系方式；不通过代码内硬编码或猜测公开地址。

## 变更和验证次序

1. 离线使用合成资料检查原数据库和新 migration；真实数据库备份及加性迁移执行由生产授权另行安排。
2. 应用 `worker/migration-recruitment.sql` 后重复执行，核对历史对象不变、六张新表、外键完整、未插入任何个人信息、配置默认关闭。
3. 配置真实已批准发送域、受理邮箱和对应权限，先用账户所有者控制的已确认收件地址及不含真人资料的测试申请验证邮件链路；检查供应商最终记录与实际收件。不得向未验证收件地址发送。
4. 核验隐私告知、适龄直接受理声明、未满 14 岁的合法监护同意渠道、联系人公开许可、留存和删除安排及后台人员权限；各项未满足前保持公开入口关闭。对外部邮件副本另行落实删除。
5. 由操作人员核对新版本、实际开放状态及安全负控；开放条件不通过时明确登记原因，保持功能可恢复。正式申请数据、token、邮箱及身份信息不进入测试报告或公开库。
6. 如需实时异步邮件状态，对已验证发送域正式配置 [Email Sending 事件订阅](https://developers.cloudflare.com/email-service/reference/event-subscriptions/)，部署启用专属 Worker Queue handler。附加环境 RECRUITMENT_MAIL_EVENTS_QUEUE、RECRUITMENT_MAIL_EVENT_SUBSCRIPTION_ID、RECRUITMENT_MAIL_EVENT_ZONE_ID、RECRUITMENT_MAIL_EVENT_DOMAIN 用于约束具体队列与授权事件来源；账户、发件及固定收件地址须与既有获准配置一致。事件必须为终态，且 provider message ID、申请编号、收件人均准确匹配已登记的 outbox 才允许状态转移。REST ID 与实际事件 ID 的真实对应关系必须以一次已授权实际投递核验，不作猜测或模糊匹配。队列未配置或无法确认对应关系时保持待核对，供应商日志由受理方复核，不臆测送达。

## 工程验证

`node --test tests/api-recruitment.test.mjs` 使用隔离 SQLite/D1 适配层和拦截的合成邮件响应，双端真实路由受理、拒绝、隐私、撤回、幂等、并发修订和安全邮件重试均可复算。测试不访问真实外部收件邮箱。该测试接入原 `npm run test:integration`，不增加独立 CI 门禁或降低检查标准。

## 独立审批锁与监护同意工程增量

新候选迁移尚未在生产执行。本次修订该**未发布**的加性迁移，使直接本人适龄声明与已核验监护同意在数据库中分别记作 age_attested=1 与 0；增加 recruitment_guardian_grants、recruitment_guardian_events 两张独立表以及实际申请 INSERT 成功后的原子授权消费触发器。先前工程补丁仍可独立追溯；如曾部署旧版 DDL，必须另行设计历史兼容迁移，不能直接重跑候选替代既有结构。本次不执行任何生产迁移。

完整招募政策摘要以 UTF-8 编码、字段顺序固定的紧凑 JSON 计算 SHA-256。字段依次为：

- notice_version（批准的隐私告知版本）
- privacy_notice_sha256（批准告知正文 SHA-256）
- retention_days（批准保存天数，整数）
- recruitment_email（批准受理地址）
- mail_account_id（批准的 Cloudflare Email Sending 账户 ID）
- mail_from（批准发件地址）
- roles（按 collector、writer、reviewer、publicity 固定次序排列，包含服务端已规范化的 id、name、description、duties、requirements、collaboration、workload。排除 status，因为招募状态由明确获准的管理人员动态调整。）

**只有独立部署批准的摘要与实际配置完全一致才开放。** 既有已生效政策的内容、岗位职责或任职条件不能由后台人员不经独立批准直接替换；联系人另受公开同意及精确散列约束。用户账户和私有 MCP 凭证撤销须在实际 review/config/retry 写入的 D1 条件中重新检查，不能只在请求开始时验证。

### 未满 14 岁的已核验监护同意路径

此功能仅提供可运行工程机制，当前没有实际核验授权、真人关系证据或正式监护确认渠道；默认关闭，不得将候选/合成测试视作已获得真人法定同意。

1. 经正式授权的两名不同且当前角色有效的核验人员，必须按已批准真实渠道核验监护人身份、与申请人的监护关系、可以安全私下交付的渠道，并首先实际取得监护人对最小绑定核验信息处理的同意。不得根据同姓、电话号码或邮箱猜测关系；不得令申请人本人代替监护人勾选。对真实依据只在依法获准的保管渠道留档；站内只登记不含个人信息的唯一不透明证据引用（不得填姓名、身份证、电话、照片、完整证明材料）。
2. 第一位核验人经站点授权会话 POST /api/recruitment/admin/guardian-grants 提交已核验申请人姓名与联系邮箱、真实核验方法、证据引用及四项明确确认（identity_verified、relationship_verified、private_channel_verified、precheck_consent_verified）；姓名与邮箱只在服务端计算用途隔离 HMAC，不在授权票表保存原始值。提交的地址和姓名仅用于将后续申请限制在经过真实核验的同一申请主体范围。该请求携带 UUID Idempotency-Key。
3. 第二位不同已获准核验人在依法授权的外部证据保管渠道独立检查同一个真实索引，才能 POST /api/recruitment/admin/guardian-grants/:grant_id/approve（If-Match、Idempotency-Key、verification_reference、independent_verified:true）。不能同人自审、不能换用其他证据索引；核验人撤权不得继续发放。成功后生成短期、私有、用途限定的 guardian_confirmation_token，由第二位核验人通过前一步已经实际核验的渠道交付真实监护人本人，绝不公开、写入URL或发送模型。
4. 经真正核验的监护人使用原确认票，在 POST /api/recruitment/guardian/confirm 提交 grant_id、guardian_confirmation_token、当前 notice_version 与 consent:true，明确同意当前申请目的及告知正文。成功获得仅用于该招募申请的 guardian_consent_token。网络重试在尚未消费且配置仍获准时可恢复同一票据；不再产生额外授权。有效期以服务端确认的 ISO 时间为准。
5. 未满 14 岁才使用 age_14_or_over:false、guardian_grant_id、guardian_consent_token。后端验证与已核验姓名+联系邮箱绑定、确切政策、版本、有效期、双方当前角色和同意状态。申请写库与一次性授权消费在同一个 D1 INSERT/trigger 事务中完成；任何失败或重复使用都不能留下新申请或消耗未实际写入的票据。本人适龄直接路径仍只用 age_14_or_over:true，不需要监护授权，不以年龄限制委员会任职。
6. 核验员可撤销尚未消费的票据。已真正核验的监护人持原确认凭据，随时可 POST /api/recruitment/guardian/revoke（grant_id、guardian_confirmation_token）；不受招募关停或政策变更阻碍。未消费票立即失效；已消费则将关联申请实际撤回、清除提交的原始个人信息及备注、取消尚未发送通知，保留必要的去标识审计直至许可期限。已发送或不确定的外部邮箱副本不能声称已远程删除，明确返回需受理方按真实合法规则处置。不改变委员会成员权限。
7. 此路径不能被公开/私有 MCP 调用，模型不接触核验引用、身份数据、联系人、授权票或监护同意证明。两名核验人、正式保管渠道、合法处理告知、真实私有交付渠道、可操作撤回/删除安排缺少任何一项时，保持 guardian_consent_enabled=false。

追加服务器配置均默认缺省：

| 名称                                       | 含义                                                                                              |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------- |
| RECRUITMENT_GUARDIAN_ENABLED               | 正式获准启用该核验方案，true                                                                      |
| RECRUITMENT_GUARDIAN_VERIFICATION_APPROVED | 实际监护核验、保存与合法确认渠道已独立核验，true                                                  |
| RECRUITMENT_GUARDIAN_VERIFIER_IDS          | 至少两位真实获准且校验有效角色的 UID，JSON 数组                                                   |
| RECRUITMENT_GUARDIAN_POLICY_REFERENCE      | 正式核验制度安全不透明引用（非个人信息）                                                          |
| RECRUITMENT_GUARDIAN_GRANT_TTL             | 已获准票据有效期，600–604800 秒                                                                   |
| RECRUITMENT_GUARDIAN_POLICY_SHA256         | 目的为 recruitment、基础政策摘要、升序核验员ID、核验制度引用、有效期的紧凑 JSON SHA-256，独立核验 |

Guardian政策 JSON 的规范键次序：purpose、recruitment_policy_hash、verifier_ids、verification_policy_reference、confirmation_channel_expires_seconds。核验票不可移用到权利保障或其他项目；重新批准的政策、处理说明或有效核验角色不匹配时，既有但未消费的票拒绝受理。

## 招募申请中心与工作流增量

独立迁移 `worker/migration-recruitment-workflow.sql` 在既有招募表旁增加申请本人绑定、工作流、加密消息、幂等记录。旧应用状态及历史表原样保留；`workflow_status` 使用 `pending/reviewing/supplement/contact/accepted/rejected/withdrawn`，其中待补料在旧接口映射为 `reviewing`。四种经项目负责人批准的岗位首次默认可申请，迁移仅一次性更新已有合法四岗位配置的status，保留原描述、政策摘要、整体受理开关和后续管理员暂停或关闭。

新线上表单的额外信息处理单独要求 `RECRUITMENT_WORKFLOW_APPROVED=true` 和 `RECRUITMENT_WORKFLOW_POLICY_SHA256` 等于当前获准的 `RECRUITMENT_POLICY_SHA256`，同时沿用实际隐私告知、留存、邮件、监护配置与政策核验。尚未配置不得采集新字段。原申请编号与随机撤回凭据保持有效；新申请的姓名、联系方式、原因、经历、岗位理解和文本材料存储为独立 AES-GCM 封装，关联应用ID作为认证上下文；新审核/补料消息及备注加密。加密从现存至少32字节的招募密钥域隔离派生，不在代码记录秘密；不得未经可恢复轮换方案改变原密钥。历史明文原件不在本次迁移中读取或重写。撤回（含既有监护人撤回）同步清除扩展加密字段和消息；既有发送邮件仍遵循获准的副本管理规则，新补料和岗位理解不通过邮件传输。补料是有限文本（最多4000字），不接受任意外部附件、身份证等材料；未满14岁追加材料须另有真实监护授权，未配置相应新授权时拒绝追加采集，原有查阅与撤回渠道不受影响。

站内和访客接口：

- `GET /api/recruitment/my/applications`：站内JWT的本人历史分页。
- `GET /api/recruitment/my/applications/:id`：本人独立详情、状态历史、反馈。
- `POST /api/recruitment/my/claim`：站内身份持原完整申请编号与撤回凭据，经精确核验一次性绑定；不支持转移到另一账号。
- `POST /api/recruitment/track`：访客完整编号与原凭据在JSON体内核验，绝不放URL；失败等价响应，匿名全局及IP限速。
- `POST /api/recruitment/my/applications/:id/supplement`、`POST /api/recruitment/track/supplement`：当前待补料状态、有效授权和CAS幂等核验后受理追加文本。
- `POST /api/recruitment/my/applications/:id/withdraw`：本人登录撤回。原 `POST /api/recruitment/withdraw` 保留访客撤回功能。关闭招募或岗位不会阻断既有历史查询或撤回；到期依独立批准留存策略处理。

仅现行有效主任/常务副主任可通过站内 `PUT /api/recruitment/admin/applications/:id/workflow` 完成受理、分派、请求补料、交流、通过、未获、反馈、恢复审核和撤回；分派对象须为当前实际获准角色。新接口以服务器 `allowed_actions` 为准，写操作使用 `If-Match` 与UUID幂等键，旧版MCP状态接口仅允许非终局首次受理，不开放个人材料、决定、备注或新工作流写入。通过只是招募决定，不会改变人员权限或自动任命。所有生产配置由有权负责人核实后设置。本次验证仅使用合成账号及内存隔离数据库，不发送真实邮件或申请。

### 办结后留存与办理复核

启用前先执行新增的 `worker/migration-recruitment-retention.sql`，可重复执行；它只回填独立留存元数据，不删除或重写旧申请正文、决定、原有截止时间。初次提交的政策期限固定成每份申请的元数据，不能借更新部署参数追溯改变。待审、办理中、待补材料或交流状态的原日期是办理复核提醒而非自动失效或删除日期。应实际复核办理必要性并联系申请人，未真实决定不得自动结案。只有真实终局通过、未获通过或撤回，才从该状态变更时刻起计算已获准留存期限；终局之间的撤回不延长原截止日期，正文仍立即擦除。恢复审核回到原复核提醒，不制造虚假办结记录。历史已经终局的记录保留原截止，不追溯延长。已消费监护授权跟随仍在办理的申请以保障监护人撤回权；清除终局到期申请后再清除无关联过期票据。未决申请最长处理期限仍须实际运营决定，并审查长期待办的必要性；本机制不自动代替正式办结。
