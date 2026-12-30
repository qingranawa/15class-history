# 正式史事、阅读版本与委员会史治理

依据现行《15班史记》编纂宪章第20、25、26、30、33、36–40及16–18条。系统登记真实站内身份的程序行为，不能代替实际审定、集体审议或自动证明外部决定。不得向申请人另行增设权利资格、删改理由或理由披露义务。

## 数据库

正式发布前独立执行 `worker/migration-editorial-governance.sql`（可重复、只增一表及一索引）。不回填历史虚假决定，不修改任何现有史事、工单、历史记录或权限。迁移后未治理的旧正式内容保持原状态及权限，不追溯认定其已由新系统审定。

## 站内正式治理

目标路径：`/api/records/:id/governance`、`/api/committee-history/:id/governance`、`/api/record-versions/:id/governance`（非原文）。仅现有有权读取目标及具备实际编纂职责的站内账户，MCP不授予治理权限。草稿作者能查本人提交，审定及管理人员按原访问规则取得授权列表。普通请求在原发布/内容保护状态下不得直接覆盖正式内容。

- GET：返回目标治理记录，`items` 中包含 `id, operation, status, base_revision, revision, reason, major_dispute, requester_id, reviewer_id, decision_reference, changes`。changes 仅在等待或已核准而未执行时保存；拒绝、执行、目标修订变化（stale）或依法删除后清除候选内容，失效候选及不再必要的自由文本不继续暴露，仅保留摘要、版本及操作元数据。旧正文不是治理表的副本；保留最小 revision 与摘要、操作员及真实决定引用。写操作回执仅返回编号/状态/版本，不使候选正文复制入幂等账本。
- POST：`{operation:'revise'|'delete'|'publish',reason,major_dispute,changes}`，If-Match 当前目标revision与独立幂等键。revise changes 必须为准备提交的完整业务 PUT payload（不含治理编号）；delete 为 {}；委史、非原文阅读版本的 publish 仅 `{status:'published'}`，审定当前草稿版本而非同时改变正文。正式内容修订/删除申请须既有管理权限，草稿发表申请保留原执笔职责。仅创建候选，不修改正式原文。
- PUT `.../governance/:uuid/review`：If-Match 治理事项revision及独立幂等键，`{action:'approve'|'reject',decision_reference,review_confirmed:true,collective_confirmed:boolean}`。真实现任审定人员独立处理，禁止申请人自审；发布稿件的作者亦不能自审。重大争议必须如实登记集体审议，硬删除由实际负责人核验合法处理决定；对于已有正式权利决定无需再次审批，见后。审定绑定具体目标及其版本、变更摘要；任何修改须重新申请。
- 经核准后仍由既有有权管理人员执行原 PUT（精确原 changes + `governance_request_id`）或 DELETE（JSON `{governance_request_id}`），If-Match目标修订及幂等键。授权和业务动作同D1批次验证；当前角色、会话epoch、修订、内容及许可不匹配时拒绝，不产生伪执行记录。
- 条文33紧急先行修订：仅真实主任或常务副主任于原治理范围内，在PUT附 `governance:{mode:'urgent',confirmed:true,reason}`；同事务记录具体既有修订、前置与候选摘要、执行人员及 `follow_up_pending`。后续 PUT `.../governance/:uuid/follow-up`，要求另一实际审定人员真实登记委员会后续审议依据、`review_confirmed:true, collective_confirmed:true`，并提交实际 `execution_revision`、`execution_sha256` 与 `outcome: confirmed|requires_revision|not_confirmed`，不自动批准内容或改变史事。
- 已发布后的委史及非原文阅读版本（包括可能曾正式发布的 withdrawn）受治理保护。首次新建只能draft、独立审定后才按原管理权限发表；历史已有正式版本不虚构追溯审定。默认阅读版本只能是实际已发表可读版本；新草稿不得通过默认指针变相公开。访问级别维持原独立正式授权、分级及发布安全门槛；合法保护性收紧保留原通道，扩大正式资产公开范围须单项独立审定，禁止紧急模式扩大公开，批量包含任何已正式史事扩大公开时整批拒绝。
- 原 DELETE 史事为依法执行硬删除，现要求正式治理或已有权利决定；不得另存原正文、拟删除候选或新的无关历史内容副本。治理表待决候选与关联阅读版本提案在合法删除后清除，保留必要非正文审计凭证。委史原有 DELETE 语义为受权归档，不等同个人信息法定擦除；实际权利请求按正式渠道核查相应数据存续与全部发布载体。

### 已作出的正式权利决定

原史事执行可以附 `rights_case_id` 以服从已有精确获准权利决定，不凭工单编号自动授权。服务端必须同一真实授权办理人/回避资格、实际当期获准政策、尚待执行的同一工单、已登记真实 decision 事件、相符事项类型、史事ID和原修订。更正 PUT 仅限正式决定绑定的确切 `content` 与必要 `title`；删除 DELETE 仅提供工单编号。工单、政策和角色在写事务内再次核验，实际执行仍需原史事管理权限，后续由原权利工作台验证业务操作及反馈，不创建虚假办结或修改工单内容。

既有未发表稿件初次投稿及审定流程保留，不自动赋予新权限；重大争议必须实际遵循委员会集体程序。历史法定删除、权利纠错和资料保留不能由新技术状态限制。生产真实制度确认和权限验收仍独立进行。

## 初稿审核与正式收录（未启用候选）

宪章第30条要求审核通过后由具备相应职权人员正式收录；第23条具体职责权限另行规定。未核实实际委员会正式发布职责前，不开启 `EDITORIAL_PUBLICATION_SEPARATED`，保留当前已运行稿件处理流程；本技术候选不代表该角色被任命、赋予职权或产生真实决议。

- 独立增量 `worker/migration-record-publication-review.sql` 不改变 records 既有状态约束、历史数据或既有出版结果。审核通过待正式收录仍以 pending_review 为底层状态，由真实有效的 `publication_review` 独立投影区分，原文阅读版本仍 draft。只有获准正式发布才原子转为 approved/published。
- 审核 POST /api/records/:id/review，仍遵循原作者禁止自审。开启时 approve 要求明确 major_dispute 布尔值；拒回保留旧行为。投影仅在管理/本人授权稿件范围内返回 publication_separated，及有效 publication_review: reviewer_id, review_revision, major_dispute, can_publish（服务端根据当前实际授权计算；任何客户端不得猜测角色权限）。历史数据不虚构审批。
- POST /api/records/:id/publish：If-Match 当前目标revision + 幂等键，`{decision_reference,publication_confirmed:true,collective_confirmed:boolean}`。须真实站内权限、现有正式管理角色中已由实际正式制度明确批准的名单 `EDITORIAL_PUBLICATION_ROLES`（JSON数组）和真实制度引用 `EDITORIAL_PUBLICATION_POLICY_REFERENCE`；空缺不开放发布。重大争议须明确已有集体审议。第30条未明定审核人/发布人必须两人，不能自创额外程序；已禁止作者自行审核。执行原子校验当前权限、会话、名册和目标修订，仅留必要、无个人信息的真实制度/决定登记引用（加摘要），不得填入稿件正文或申请人资料。非空引用及摘要不能自动证明外部决议或集体审议真实存在，正式开启前应核定实际登记及查证规则。重复启闭配置不能使有效待收录绕回旧自动发布；正式修改稿件需重新审核。
- 配置开启前须确认实际正式岗位职责、通过必要授权，以及书面办理程序，先核验Pages和Worker同源；不要把工程配置当成制度批准。暂缓、不予收录意见与既有驳回语义的进一步组织制度确认仍待办理。
- 委史 DELETE 现有语义为正式受权归档，不产生法定个人信息擦除结果。现有权利决定服务端精确绑定的是 records.id，而非 committee_history.id；没有可核实专属委史决定时不提供伪擦除/绕过入口。需另行确定实际权利办理对应委史对象及各数据载体的合法决定、执行和核验契约，不能以归档替代依法应删，也不可自行删除实际数据。

### 委史依法擦除的待确认事项

当前委史归档记录带 deleted_at 且默认不公开，但正文仍保存在委员会史表中；这一操作只代表归档。现有权利决定的结构化 record_id、record_revision、执行匹配器及关联查验都针对普通史事，不能把数字相同的 committee_history.id 解释为原工单的授权。

在委员会确认适用制度后，正式擦除必须通过可核实的权利决定扩展契约：独立标识目标类型、目标ID、审核时修订号、实际权利决定及其范围（涉及部分信息还是完整材料）、实际办理者、回避资格和必要批准；按决定执行精确擦除/匿名化并验证关联索引、相关版本、公开页面及合法缓存，不保留决定要求去除的原文副本，审计仅留不含该个人信息的必要程序凭据。该契约目前没有配置、未部署且没有自动作出擦除决定。既有归档及保留记录不被静默改写或解释为权利工单办结。
