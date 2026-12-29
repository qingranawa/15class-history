# 权利保障与监督受理接口

本模块独立于招募业务，保留既有公开 MCP 八项工具及原史事权限。宪章第十三至十八条规定入史者权利，第十七条规定五个工作日内**受理**，并未承诺同一时间内办结。第二十五、三十三、四十二至四十六条仍适用。任何技术状态不替代真实审议、回避核验或史事处理决定。

## 默认关闭及正式配置

先在隔离数据库执行 `worker/migration-rights.sql`。迁移重复可执行，只创建本模块自己的记录、表、索引及消费触发器，不修改旧表、旧资料。未迁移或未配置时不会接受生产申请。

正式开放由以下**相互独立的真实授权与保密配置**共同决定：

- 以安全环境变量配置独立随机 32 字节密钥 `RIGHTS_DATA_KEY`（64 个小写十六进制字符）；不得提交密钥、放进客户端、日志或普通聊天。所有私密正文、附件、办理意见与核验依据经 AES-GCM 随机 IV 加密，查询/一次性凭证仅以 HMAC 存储。密钥丢失会影响原始事项查询与证明恢复，须制定保密备份及轮换方案。
- 正式批准并独立配置 `RIGHTS_ACCEPTANCE_ENABLED=true`、`RIGHTS_PRIVACY_APPROVED=true`、`RIGHTS_RECUSAL_POLICY_APPROVED=true`、`RIGHTS_NOTIFICATION_CHANNEL_APPROVED=true`。
- `RIGHTS_POLICY_SHA256` 固定经审议的下列 UTF-8 JSON 字符串 SHA-256（64 个小写十六进制字符）。键顺序与下方精确定义一致，JSON 无空白，数组为去重后的数值升序，布尔真实布尔，保存天数为数字；管理员界面提交配置不能代替实际部署批准。
- 正式批准联系信息后，独立配置 `RIGHTS_CONTACT_APPROVED=true` 和 `RIGHTS_CONTACT_SHA256`（已批准的完整联系文字 UTF-8 SHA-256）。未经授权的联系信息不得公开。删除已公开联系信息不需要新的公开授权。
- `RIGHTS_ALLOWED_ORIGINS` 可选，逗号分隔的准确 HTTPS origin；默认仅同源和不带跨站浏览上下文的协议客户端，不支持通配符。外部来源必须实际已获准。
- 权利事项默认以经批准的站内通知流进行反馈，管理员待办和申请人自己的通知与进度时间线从真实事件记录产生。没有已配置并验证的邮件服务时，不显示邮件已送达。若后续接入已有邮件服务，应另行确认实际接收方及权限，且仅发送最小必要的“有事项待处理”通知，不在普通邮箱传输报告、证据或内部决定。

政策固定数据 JSON 的键顺序：

```js
JSON.stringify({
  notice_version,
  privacy_notice,
  retention_days,
  allowed_handler_ids: [...allowed_handler_ids].sort((a, b) => a - b),
  conflict_screener_ids: [...conflict_screener_ids].sort((a, b) => a - b),
  approved_policy_reference,
  anonymous_submission_enabled,
  guardian_consent_enabled,
  guardian_verifier_ids: [...guardian_verifier_ids].sort((a, b) => a - b),
});
```

新告知需新版本。未重新批准的变更不得覆盖已生效政策或增加管理员、核验人员权限。若部署钉住新政策但尚未完成配置，管理员私密访问及新提交关闭；申请人应仍能凭原授权查询及撤回已有事项，恢复旧政策精确钉住值可恢复原合法办理。留存期限在受理登记时快照，未办结不能仅因时长而清除；办结/撤回后仅依核准期限清理。管理员 `POST /api/rights/admin/maintenance` 执行到期记录物理清理；正式运行需依批准保留规则安排独立定时清理，查询接口不会返回已过期记录。现有部署仍需审批、真实密钥、负责人及回避权限，不能凭功能测试宣告已经开放。

## 事项及公开办理

站内 `/rights` 提供权利告知、办理申请、我的申请及监护人确认与撤销，史事阅读页面可携带已知史事编号进入办理。`/admin?tab=rights` 为符合权限的管理及监护核验入口。页面状态由下述真实接口确定，而非以页面可访问作为受理开放的依据。

`GET /api/rights` 返回真实 `open`、`types`、已批准的 `privacy_notice` 和 `notice_version`、联系入口、附件额度、`tracking_enabled`、`anonymous_submission_enabled`、`guardian_consent_enabled`。以下定位/说明任选可识别事项，而非提交证明条件。

| 类型     | 类型键            | 专属可选信息（`fields`）                 |
| -------- | ----------------- | ---------------------------------------- |
| 查阅     | record_access     | scope                                    |
| 异议     | record_objection  | disputed_content, objection_reason       |
| 更正     | record_correction | original_content, proposed_correction    |
| 隐私     | privacy           | personal_information, protection_measure |
| 删除     | record_deletion   | deletion_scope                           |
| 其他权利 | other_rights      | 无                                       |
| 史事举报 | record_report     | reported_object, alleged_behavior        |
| 职员举报 | staff_report      | reported_object, alleged_behavior        |
| 投诉     | complaint         | complaint_object                         |
| 申诉     | appeal            | original_case_id, appeal_reason          |

`POST /api/rights/cases`：`Idempotency-Key` 必须是随机 UUID。提交：

- `type`，以及可识别的 `record_id`（数字）、`related_matter`、`description`、`requested_action` 或专属 `fields`；申请删除不得强迫提供删除理由，查询、删除等可直接由关联史事编号定位。公开响应不能确认未公开史事存在或泄露其正文。
- `contact` 选填，允许仅以隐私凭证取得进度和反馈。允许非注册申请；匿名举报机制因涉及回避尚须正式制度授权，不代表其他权利必须实名。职员举报可提供 `reported_user_id` 已知职员ID，初始提示永久不由核验员改写；如主体存在矛盾，须另循正式复核，原提示主体和实际核验主体均不能读取处理该事项。
- `attachments` 选填：最多3个，每项 `{name,mime,data_base64}`，单件不超过 1 MiB，允许纯文本、PNG、JPEG、PDF，类型、文件头、大小、名称及文本控制符均检查。仅在经过权限核对后下载，绝不内联渲染或作为公共URL，`application/octet-stream`、`Content-Disposition: attachment`、nosniff 及 sandbox CSP。文件头检查不等于病毒扫描，正式处理人员须遵守安全附件检查流程，未经审慎核查不得打开不受信任文件。
- `consent:true`、当前 `notice_version`；根据实际适用年龄填写 `age_confirmed_14_plus`。未满14需要实际独立监护人同意，详见下节。
- 浏览器先生成随机 32 字节 `receipt_token`（64 位小写 hex），保留同一请求和凭证处理重试；不进入 URL、公开日志或其他人的设备。

成功201、完全相同幂等重试200，返回真实 `{case_id, status, created_at, receipt_token}`。事项号由随机生成，**仅事项号从不授权查询**。未开放503，缺少授权403或统一404，冲突409，频率限制429。公开直接写入同源校验且采用归一 IPv4、IPv6 /64 与全站原子限流。账户 JWT可绑定本人事项；未登录者可直接使用安全凭证办理。公开写入不授予任何账户成员角色。

| 操作         | 路径及参数                                                                                                                                            |
| ------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| 个人事项列表 | GET /api/rights/mine（本人 JWT，page/page_size）                                                                                                      |
| 个人详情     | GET /api/rights/cases/:case_id（本人 JWT）                                                                                                            |
| 访客安全详情 | POST /api/rights/cases/:case_id/track，{receipt_token}                                                                                                |
| 补充         | POST /api/rights/cases/:case_id/supplements，{receipt_token?,message?,attachments?}，可用幂等键；同意失效、政策变更、已终止时不继续采集               |
| 撤回         | POST /api/rights/cases/:case_id/withdraw，{receipt_token?}；清除申请内容、附件及消息正文，保留必要的非正文状态；原有本人凭证可查看撤回状态            |
| 附件         | POST /api/rights/cases/:case_id/attachments/:attachmentId，{receipt_token?,format:"json"?}；默认安全下载，JSON模式仅同权限返回{name,mime,data_base64} |
| 本人站内通知 | GET /api/rights/notifications；POST /api/rights/notifications/read {event_id}；只认证本人                                                             |

详情仅包含本人提交内容、本人可见结果、公开进度、附件元数据及 `supplements_allowed`、`guardian_reverification_required`。不返回内部意见、第三方申请资料或内部审计。

## 未满14真实监护同意

上线前须依法确认实际独立核验人与适用流程，而不是依赖勾选。年龄分流是收集个人信息的保护机制，不是入史者的权利资格限制。不在获准前收集申请人的姓名、生日、身份证、证据文件；如未获准开启网上核验，请利用已核实的合法替代渠道，而非强制注册或假称完成同意。

监护自动通道还需 `RIGHTS_GUARDIAN_POLICY_APPROVED=true`、至少两名经独立授权的现有办理人员 `guardian_verifier_ids`、实际已批准联系渠道，以及已精确批准的 `guardian_consent_enabled` 政策。编号与随机凭证不得进 URL、公开日志或 MCP。

1. 申请人本地生成原始进度凭证，仅将其 SHA-256（小写 hex）承诺码交经验证的监护核验渠道，绝不共享原始进度凭证。
2. 经批准的第一名核验员实际核验监护关系及相关同意依据后，站内 JWT 调用 POST /api/rights/admin/guardian-consents，随机幂等键及 `{type,notice_version,receipt_commitment,guardian_relationship_verified:true,guardian_consent_verified:true,verification_reference}`。仅登记最小证据索引，不在系统保存身份证照片、监护人个人档案等无关信息。返回待独立核验 `{consent_id,status,expires_at}`，没有提交票。
3. 另一名不同的、已授权的核验员，GET /api/rights/admin/guardian-consents 或 /:id，独立复核真实证据。PUT /:id/approve，随机幂等键，`{verification_reference,independent_verification_confirmed:true}`。只有真实独立核验完成才生成 30 分钟 `guardian_confirmation_token`，经已核实私有渠道交监护人本人。不得在普通聊天向无关者分享。
4. 监护人 POST /api/rights/guardian/preview，`{consent_id,guardian_confirmation_token,receipt_commitment,notice_version}`，确认服务端给出的具体用途和告知。明确同意后 POST /api/rights/guardian/confirm 同字段加 `consent:true` 交换一次性、30 分钟 `guardian_consent_token`。核验或领取后重复确认不会生成新票。
5. 原申请人 POST /api/rights/guardian/verify，`{type,notice_version,receipt_token,guardian_consent_token}`，实际成功才开放申请内容输入区域。提交同一凭证和 `age_confirmed_14_plus:false`、监护同意票，D1 触发器同一事务原子消费，绑定原授权目的及告知版本。已消费票不得用于另一事项或再次提交。相同幂等重试可恢复原登记结果。
6. 监护人保留原确认票和承诺码，可 POST /api/rights/guardian/revoke `{consent_id,guardian_confirmation_token,receipt_commitment}` 独立撤销，无需取得申请人的原始查询凭证。原申请人也可用自己的 receipt 和提交票撤销同意。核验员仅依真实撤销依据可 POST /api/rights/admin/guardian-consents/:id/revoke `{verification_reference}`。撤销后不得新采集补充资料，仍可查询、撤回原事项。旧票不因系统故障恢复或权限提升而变成新同意。未经实际操作，不能声称某位监护人已授权。

初次核验有效期24小时；独立核验后确认票与确认后提交票有效期分别30分钟；均为安全能力有效期，不是入史者提出权利请求的时限。所有 `expires_at` 为 Unix 秒。

## 管理、执行与 MCP

正式现有 SupervisorGeneral/DeputySupervisor/Chairperson/ExecutiveDeputyChair 角色加精确批准人员名单，才能读取、处理。配置仅主任/常副级站内 JWT。

- GET /api/rights/admin/cases：`category` rights/report/complaint/appeal、`type`、`status`、`search`（仅事项编号）、`page`、`page_size`、`sort` newest/oldest，真实分页/统计含 pending/processing/feedback/closed。回避主体从统计与列表排除。
- GET /api/rights/admin/cases/:id，受权详情及 `allowed_actions`。未知职员举报主体仅获准独立核验员读取最小核验线索，没有申请人、举报事实、附件或关联史事。矛盾对象不能解锁原被举报人。已撤回/办结不可变更。
- GET /api/rights/admin/assignees?case_id=...；PUT /api/rights/admin/cases/:id/action，`If-Match: "<revision>"` 和随机幂等键。服务端只允许实际状态下操作，包含 accept/assign/process/request_supplement/decision/verify_execution/feedback/close 及未知举报主体独立 resolve_subject（须如实登记核验依据，禁止自己化解矛盾）。
- 决议可能需要史事变更时，必须由既有权限及正式程序完成；事项API本身不直接修改史事。更正决议绑定真实基线revision、明确核准目标完整正文（可含标题）、决议依据；隐私的访问等级保护绑定核准等级；删除按原正规史事API。验证必须实际查到原业务审计与相应版本/活动关联状态，并与事项修订在同一 D1 CAS 中原子核对后才允许反馈与办结。不同措辞的已发布阅读版本不能仅凭原正文更新宣告已经同步；外部其他发布载体仍需人工依法核查，不能自动认定。涉及重大争议仍须真实集体决议。
- GET/PUT /api/rights/admin/config，配置修订 CAS；POST /api/rights/admin/maintenance 到期清理。配置修改与正式审批分别处理。
- GET /api/rights/admin/notifications；POST /api/rights/admin/notifications/read {event_id}；仅符合本事项的批准管理权限、回避、在办状态，内容只含通知编号/事项类型状态。实际私密事项及证据不以邮件或通知正文扩散。
- 安全动作使用当前角色、有效会话/插件凭据、审批配置修订、主体回避及目标修订同事务保护；变更竞争返回409，不产生伪审计或伪通知。措施不能通过技术状态减少法定权利。
- 私有 MCP 增量 `rights:read`、`rights:review` 必须重新明确授权；仅精确 GET 列表/匿名事项状态，PUT 仅 accept/process，不提供姓名、关联史事、真实联系方式、证据/附件、内部意见、监护票据、分派、决议、反馈或删除。敏感事务必须在站内授权界面完成，既有公用 MCP 路由不增加权利保障数据。

## 验证及尚待配置

`node --test tests/api-rights.test.mjs` 对真实 Worker 与 Pages 两个入口使用合成 SQLite/D1 适配器，验证真实登记、去重、匿名凭证、授权/回避、原子正规史事执行证据、并发配置/角色/会话撤销、跨源和限流、附件加密、状态/通知、双核验监护同意以及迁移。未使用生产人员、案卷、录音、真实邮件或生产密钥。

正式启用仍需经授权实际制度、回避及监护核验程序、真实受理联系方式、保留周期批准、独立密钥安全注入、生产 D1 迁移及清理调度，生产环境管理员与监护人操作链路的真实验收。未满足条件时保留权利告知及依法可用的替代联系渠道，不伪造办理成功。
