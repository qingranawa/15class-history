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

站内主任或常务副主任可由 `/admin?tab=tickets` 现有工单管理页的「权利制度配置」对话框，使用正式账号读取和编辑上述政策、保留期限、获准办理/回避/监护人员及经批准的联系文字。配置接口只向该角色返回当前符合办理资格的在用账号和角色（不返回名册或其他账号字段），写入沿用原有服务端权限校验、修订号和审计记录；冲突不自动重试。页面显示真实服务端开放状态及独立批准状态，可计算候选政策和联系文字的 SHA-256 供人工核定，不能自行设置环境变量或代替批准。先保存关闭状态，经独立环境核准后重新读取，再明确请求开放。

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

新告知需新版本。未重新批准的变更不得覆盖已生效政策或增加管理员、核验人员权限。若部署钉住新政策但尚未完成配置，管理员私密访问及新提交关闭；申请人应仍能凭原授权查询及撤回已有事项，恢复旧政策精确钉住值可恢复原合法办理。留存期限在受理登记时快照，未办结不能仅因时长而清除；办结/撤回后仅依核准期限清理。管理员 `POST /api/rights/admin/maintenance` 与 Worker 定时处理共用同一保留政策核验及清理逻辑。仅清理状态为已办结或已撤回、到期时间和自最后更新时间起的登记保留期限均已届满、并与当前正式政策摘要、告知版本和保留天数一致的事项；关联事件、材料、幂等操作、通知读取及工单元数据按既有外键级联删除。历史政策摘要不再匹配的记录暂不自动清理，需独立核定原政策及其合法处置；未办结记录绝不删除。Worker 仅在独立批准 `RIGHTS_RETENTION_APPROVED=true` 且实际政策核验通过时执行，独立 Worker 配置声明每日 UTC 03:00（北京时间 11:00）触发器，仍需独立确认真实部署与调度结果；声明不等于生产已安装或启用，不能自动批准任何配置。查询接口不会返回已过期记录。现有部署仍需审批、真实密钥、负责人及回避权限，不能凭功能测试宣告已经开放。

## 事项及公开办理

站内 `/rights` 提供权利告知与业务导航，工单、凭证查询、本人史事及监督举报使用第二阶段独立路由。史事阅读页面可携带已知史事编号进入办理。账号中心的「我的工单」及后台 `/admin?tab=tickets`、`/admin?tab=reports` 分别提供本人查看、工单办理、独立监督；旧入口继续兼容。页面状态由真实接口确定，而非以页面可访问作为受理开放的依据。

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

## 工单与独立监督入口（第二阶段）

升级已有数据库时，先执行 `worker/migration-rights.sql`（已执行也可重复），再执行 `worker/migration-rights-ticket-workflow.sql`。后者仅追加 `rights_ticket_meta`，旧工单、历史审计、监护凭证与冻结史事均保持原样；新建库 `worker/schema.sql` 已包含同结构。数据库迁移及正式授权仍须完成独立运行验收。

- 权利首页 `/rights`、按事项办理 `/rights/ticket?type=...`、安全查询 `/rights/query`、本人史事查阅 `/rights/records`、监督举报 `/rights/report`、个人工单 `/account?tab=tickets` 独立入口。第十八条的权利行使不受成员身份及访问等级限制；不能自动核查或访问的史事，请由权利查阅工单走依法独立核查，不向未授权用户显示题目、正文或存在性。
- 新专属可选字段：异议 `objection_type`；更正 `correction_reason,factual_basis`；隐私 `related_page,additional_notes`；其他权利 `subject`。旧字段保持有效，`privacy_protection` 作为 `privacy` 的别名，不改变历史类型；申诉保留 `original_case_id,appeal_reason`。各项仍按可识别事项受理，不将证据、删除原因或注册身份当作普遍必要条件。
- `GET /api/rights/records` 仅实际站内认证用户可获取自己的经核验名册绑定状态、当期告知版本和 `query_enabled`，不读取或返回姓名。年满十四周岁须本人明确确认年龄条件与当前个人信息处理告知后，方可通过 `POST /api/rights/records/identity` 发送 `{age_confirmed_14_plus:true,consent:true,notice_version}` 获取经核验的本人姓名。`POST /api/rights/records/query` 在消息体提交 `{name,age_confirmed_14_plus:true,consent:true,notice_version,page,page_size,grade?,type?}`；未满十四周岁或不能确认年龄条件时，当前自动查询尚无独立获准的监护同意机制，不采集姓名或执行自动搜索；提供现有真实监护核验及人工查阅途径，权利行使不受年龄条件限制。服务端把用户输入与自身仍有效的 canonical 名册姓名核对，仅当另行正式批准的 `RIGHTS_OWN_RECORD_LOOKUP_APPROVED_SHA256` 与核准 `RIGHTS_POLICY_SHA256` 一致才可查询。用户名、显示名、任意姓名、未验证绑定、撤销绑定、插件凭证或旧告知绝不授予查询权限。只匹配普通阅读等级内、已审定且至少一个已发布可读版本的史事，依据经独立核验的人物绑定或可读版本姓名文本，去重且只返回 `{id,title,date,grade,type,match_type,detail_url}`；`verified_character` 表示经核实的结构化关联，`own_name_candidate` 仅供后续独立核查，不能被视为身份或名誉认定。不得借此功能获取第三方名单、正文、隐藏史事、管理等级或未公开版本。未正式开放查询时不返回姓名，也不读取提交的姓名请求体；姓名仅在私有请求体发送，不进入URL。
- `POST /api/rights/reports` 复用同一加密、监护、幂等、附件、防枚举、来源和限流规则，类型 `record_report|staff_report`，独立 `report_category` 白名单 `charter_violation|rights_violation|editorial_misconduct|abuse_of_authority|rights_handling_misconduct|other`，`fields.reported_object,alleged_behavior,related_persons` 以及可选 `record_id`、`reported_user_id` 或 `reported_user_ids`（真实已知的账号号）。匿名 `anonymous:true` 仅在独立已批准匿名政策下使用，不带账户 Authorization 或联系方式；仍可凭私有查询凭证追踪。旧 `/api/rights/cases` 的旧报告字段、已存工单保持兼容；不接受新增的多账号回避数组，必须使用专用路径，防止改变旧幂等摘要。新旧入口的新史事举报同样隔离待筛查。
- 独立举报最初只允许已批准回避筛查员获取最小类别与回避账号标识，禁止浏览申请人、举报事实、材料、联系方式及内部审议。首批已知关联职员标识、关联史事作者/审核者持久登记为回避条件，不视为违规认定；当前史事作者/审核者也即时回避。经过独立核验的 `resolve_subject` 必须保留所有既有回避对象才能开放正常办理，并永不向涉事对象、申请人自己的管理身份或未获准人员开放。新筛查 `subject_resolution_mode:multiple` 返回 `conflict_user_ids` 并接受 `{subject_user_ids:[...],decision_reference}`；如独立证明无任何关联用户方可选择 `{subject_user_ids:[],no_implicated_user:true,decision_reference}`，不可删除原始提示，旧单主体 `legacy` 仍使用 `subject_user_id`。任意多个AI意见不能替代真实独立核验。
- `GET /api/rights/mine` 和管理列表支持 `status,type,category,search,page,page_size`，类别 `non_report` 排除监督举报，`report` 仅举报。`search` 限事项号前缀。内部历史状态保留不变；`display_status`/`disposition` 区分 `not_accepted`（不予受理）与正常 `closed`（已办结）；`rejected` 为筛选兼容别名。`statistics.active` 为待受理、受理、办理、补充、执行和反馈实数汇总，排除已办结、不予受理、已撤回，按实际授权及类别计数。详情明确 `withdraw_allowed`、`supplements_allowed`。成功回执增加规范 `type`；所有事项仍须以实际账号或安全凭证查询，事项号本身不授权。
- `reject` 及 `reopen` 是附加的正式办理权力，只有项目负责人层级、原已批准办理权限、当前正式政策与另行准确部署 `RIGHTS_TICKET_LIFECYCLE_APPROVED_SHA256`（等于经核准的 `RIGHTS_POLICY_SHA256`）共同具备时才提供。`reject` 仅待受理，必须 `public_message`（具体理由）、`remedy_guidance`（救济渠道）及 `decision_reference`（正式依据）；`reopen` 仅未过期已关闭，必须公开说明与正式依据；既往反馈、状态及加密审核证据保留，历史执行核验快照写入加密审计，新的执行需重新核对。撤回（包括内容与附件清除）和监护同意撤销均不等同于工单拒绝、删除史事或重开，已撤回工单不可重开。上述操作仍受原事务CAS、会话撤销、角色、回避、配置修订及幂等保护；没有真实政策和依据不得自动假定审批完成。

### 管理端独立办理工作区

工单管理与监督举报的列表保留条件、分页及返回焦点，详情在现有 `/admin?tab=tickets` 或 `/admin?tab=reports` 的主工作区打开，不另造审批路由。办理操作只依据服务端 `allowed_actions`，在工单修订号及回读确认后清除该操作的草稿；未知结果、并发冲突和其他独立表单的草稿仍受离开保护。完整获准详情可返回 `admin_access:"full"` 及既有实际办理人的最小账户标识 `assigned_handler:{id,username,role}|null`；筛查详情 `admin_access:"screen"` 不返回办理人姓名、原申请正文、材料或关联史事。

- `POST /api/rights/admin/subject-options` 请求体 `{case_id,username?}` 仅供同案具备当前正式政策授权、独立回避筛查身份及 `resolve_subject` 合法操作的站内人员使用，禁止插件、涉事者及未授权者、已完成筛查者；不接受其他筛选、任意账号编号或前缀枚举。省略账号名仅返回本案已登记回避对象的最小账号字段；填写完整、已独立核实的准确账号名才可精确查询。响应 `{required_ids,required,matches}`，每个账号只含 `id,username,role,active`；不返回名册姓名、联系方式、申请人关联、举报正文或审批结论，查询词只在私有请求体发送。实际会话、当前配置修订、事项修订及利益冲突在同一 D1 批次复验；查询受频率限制。停用历史账号在已登记范围内仍必须保留。查询及选择不构成事实认定，提交原 `resolve_subject` 仍必须独立核查依据、保留全部已有/动态回避对象、禁止自核、遵守原有上限及事务核验。
- 办理人选择沿用已获准、按该案回避过滤的 `/api/rights/admin/assignees`；仅在界面本地筛选返回的账号名/职务，不放宽服务端候选集。监护核验仍独立登记、独立复核、本人确认及撤销，确认票仅在当次可见、未写入持久存储，不因工作区转移而重新签发。

## 专属办理中心（第三阶段）

在既有两轮迁移之后执行可重复的附加迁移 `worker/migration-rights-dedicated-forms.sql`。仅增加一张专属表单元数据表及其索引；历史工单类型、正文、审计、已核准规则及史事内容不修改。新提交增加可选 `form_kind`，保留所有原 `type` 及旧请求幂等摘要：

| form_kind        | 原 type           | 专属规则及新增字段                                                                                    |
| ---------------- | ----------------- | ----------------------------------------------------------------------------------------------------- |
| access           | record_access     | scope；已验证的本人自动查阅仍使用独立真实身份及政策核验                                               |
| objection        | record_objection  | objection_type（真实性、准确性、表达方式、权益侵害、其他符合宪章的异议）、factual_basis               |
| correction       | record_correction | 保留原文、建议更正、理由、事实依据                                                                    |
| anonymize        | privacy           | protection_measure=匿名化；suggested_alias、related_content；可选经实证核验的本人 person_id           |
| restrict         | privacy           | protection_measure=限制公开范围；desired_scope、urgent_risk；范围及风险选项验证                       |
| delete           | record_deletion   | deletion_scope（整篇史事、特定段落、特定个人信息、其他范围）、deletion_detail；不得要求删除理由或证据 |
| review           | appeal            | original_case_id（真实本人原工单）、decision_objection、appeal_reason                                 |
| withdraw-consent | other_rights      | subject=撤回同意、consent_subject、consent_reference、withdrawal_scope、additional_notes，仅人工受理  |

具备真实原监护凭证的撤销走原独立 `POST /api/rights/guardian/revoke`，不伪造提交工单；原撤销时间和加密撤销依据留存，不伪造签名或外部权力。无法提供原票据、其他同意撤回请求通过人工办理，不声称已撤销原同意。以上选填信息不得被设置为普遍资格限制；明确可定位的史事ID即允许申请，未知或不可见史事仍可给人工核查线索，不透露其是否存在。

- `POST /api/rights/options/records` 请求 `{query?,page?,page_size?}`，只返回正常普通阅读权限内已审定且至少一个可读已发布版本的史事 `{id,title,date,grade,type,access_level}`；不接受管理读权限旁路。访客仅公开史事。
- `POST /api/rights/options/people` 同参数，限定站内本人实际有效名册绑定及独立已核验人物关联、关联普通可读已审定史事，返回 `{id,name}`；不提供第三方姓名枚举。提交匿名化选中人物可附顶层 person_id，同事务再次验证；未知人物可提供人工线索。
- `POST /api/rights/options/cases` 同参数，仅本人站内认证的未过期原工单，按编号前缀检索，返回 `{case_id,type,status,created_at,revision}`，不得提供他人案卷。专属 review 可填写可选已核验 original_case_id；站内本人账号或独立原工单查询凭证 `original_case_receipt_token` 验证，失败统一404，凭证不进入持久字段、公开日志或返回体。无授权原工单时可提交人工核查线索，不能把未经验证编号当成实际关联。
- 以上选项查询为同源私有请求，查阅内容最小化，限流且仅正式受理开放后可用；服务端在读取批次内验证会话、访问等级、配置版本与绑定。分页服务端最多40；查询词不入URL。
- 新提交回执、工单列表及详情增加 form_kind；旧记录为 null，按原类型识别。受权详情可增加 person_id、related_case_id，仅真实已校验关联。列表支持 form_kind 筛选。撤回在既有原子办理流程中清除专属关联及原正文；已办结或撤回的关联对象随既有正式留存机制处理。
- 不增设任意重关联、反审、授权、自动改史事或变更状态的自由操作；既有状态与真实 allowed_actions、回避、审核及执行审计规则继续适用。正式申诉审议及匿名化具体处理应由现实授权人员按现行宪章完成。

## 独立匿名举报追加批准（既有工单连续性）

这是现行受理政策的额外、限于两类监督举报的批准，不是替换主政策。既有 `rights_config`、原 `RIGHTS_POLICY_SHA256`、原告知/联系/办理及回避名单、留存、监护票据及已登记事项均不改写。既有主政策本身已批准匿名时继续沿用原契约；以下追加路径仅适用于主政策已经精确核准且主政策中的匿名字段为 `false` 的情况。不得以任一布尔开关代替精确批准，不接受自报政策摘要或客户端批准。

### 独立批准及启用

1. 在正式受理政策仍有效的前提下，独立核对批准的原告知确实适用于匿名方式，正式决定仅新增匿名举报（不扩大处理人员、回避、材料、留存或监护范围）。若实际告知本身不适用，不得使用本路径代替必须重新办理的告知/许可。保持主政策原字段与原精确摘要；不得将历史案、历史票据摘要写为新批准值。
2. 固定主政策的规范 JSON（沿用前文顺序及人员排序），复制该对象且只将 `anonymous_submission_enabled` 设为 `true`，计算 UTF-8 JSON 的 SHA-256，记为 `anonymous_candidate_sha256`。根据真实另行批准的决定引用，计算以下精确 UTF-8 JSON 的 SHA-256（对象键顺序如下；空或未核实的决定引用不可接受）：

```js
JSON.stringify({
  kind: "rights-anonymous-report-policy-v1",
  base_policy_sha256: /* 现行已核准的原 RIGHTS_POLICY_SHA256 摘要 */,
  anonymous_candidate_sha256: /* 上述仅匿名字段变化的候选摘要 */,
  approved_policy_reference: /* 实际新增匿名举报许可的正式决定引用 */,
})
```

3. 完成独立批准后，设 `RIGHTS_ANONYMOUS_REPORT_POLICY_REFERENCE` 为该真实引用，`RIGHTS_ANONYMOUS_REPORT_POLICY_SHA256` 为上述精确批准摘要。`RIGHTS_ANONYMOUS_REPORT_INTAKE_ENABLED` 默认为关闭；仅在主政策、追加批准及整个受理入口实际满足门禁、两端兼容验收后显式设 `true`。未满14周岁仍须实际有效的双人独立监护核验及监护人同意；在另行正式确认匿名方式适用其独立监护批准前，勿设置 `RIGHTS_ANONYMOUS_REPORT_GUARDIAN_APPROVED_SHA256`，该模式的匿名入口关闭，原正常权利/监护办理不受影响。若真实批准其适用，额外固定为同一追加批准摘要；任何不符均拒绝，不改旧票据或伪造监护同意。
4. 新增 `worker/migration-rights-anonymous-policy.sql` 是幂等增量表和约束，必须先完成受控备份与合成复验，在共享生产 D1 上按正式变更流程执行，核实旧业务表和原案不变。随后 Pages 和独立 Worker（包括留存任务、授权 API 的所有可达实例）均必须部署认识该追加政策的版本，先默认关闭新收件实测原受理和合法旧案能力，再配置精确追加批准并按批准开启新收件。不能用旧版本访问已登记追加政策的案；首个新匿名案件登记后，不得回退到不认识追加政策绑定的旧版本，需回退时关闭新收件并使用保留绑定/回避门禁的兼容版本，不改案卷。

### 生效、处理和撤销

经追加批准接受的新匿名事项仅通过专属报告流程，在不携带会话凭证、不绑定账号、不保存联系方式、完成相同年龄/监护及告知验证时登记。主政策摘要与原告知仍原样保存在事项中，附加审批表 `rights_case_anonymous_policies` 在同一事务另存精确主政策摘要、追加批准摘要和告知版本，仅绑定该匿名新案；不回填既有事项。此记录不可独立修改或拆离，只随合法事项清理级联。

当前有效主政策、真实站内办理人权限、独立回避与筛查等原门禁持续生效，并对追加绑定精确校验。停收将 `RIGHTS_ANONYMOUS_REPORT_INTAKE_ENABLED` 设为 `false`，既有正常事项及合法已登记匿名事项仍按原有效批准继续办理。正式撤销追加政策批准时撤去其精确 pin，或撤销独立监护适用批准；对应事项不再向办理端暴露或接收新增补充，未获授权不得自动清理或转为其他政策，申请人仍保留凭原安全凭证查询/撤回的权利；原有效主政策下其他事项及监护票据不受影响。任何其他正式政策变更仍按现行独立治理程序办理。

只读上线验收核两端 `GET /api/rights` 的真实 `open`、`anonymous_submission_enabled`、`anonymous_guardian_submission_enabled` 和原其他能力；独立合成 D1 先验证原待办、监护票据保持、合法匿名举报→回避核验→办理→反馈→凭证查结果、停收/撤销和留存边界。不得以真实举报、真实监护材料或其他人员身份作上线测试。
