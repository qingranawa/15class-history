# 公告与委员会文件后端合同

## 数据与权限

公告及委员会文件分别保存于 `announcements`、`committee_documents`；正式编号非空时同类唯一（NFKC、小写识别）。迁移 `worker/migration-announcements.sql` 仅添加新表、索引，不改变历史、人员、史事和其他业务表。不得在仓库提交真实公告、决议及附件。

初始分类由独立迁移 `worker/migration-publication-categories.sql` 登记，必须在原公告表迁移之后执行。项目负责人指定公告8类及文件12类，固定 CAT-UUID，重复执行仅补充不存在的种子，既有改名、停用、修订及同名自建分类均不覆盖。新安装由 fresh schema 同步初始化。分类登记不创建公告、文件、组织决议或发布授权。

管理接口仅限当前有效的主任或常务副主任站内 JWT。默认可创建、编辑、送审草稿；审核、正式发布、可见范围、效力处置和分类管理须部署环境配置已批准的真实授权人员。独立审核人不得为草稿创建者或最后编辑者。审批、签发、发布不是同一操作，也不自动形成委员会正式决议。

`PUBLICATIONS_POLICY` 使用已批准 JSON 原文；`PUBLICATIONS_POLICY_SHA256` 为其精确 SHA-256。配置包含 `reference`（真实已批准常规发文制度引用）、`review_ids`、`publish_ids`、`effect_ids`、`visibility_ids`、`category_ids`（现行角色且有效的授权人员编号数组）及可选 `decisions`（真实正式文件逐项授权记录，每项 `publication_id,action,reference`，不填即无该项授权）。普通公告经真实独立审核和已批准发文角色正常操作，审计以政策引用为依据，不将用户自填字符串解释为组织批准。正式文件发布、定时、修订、撤回、归档及效力变更必须匹配逐项决议记录。置顶、取消置顶使用独立已批准发布角色。缺配置不开放正式动作。配置须通过现行组织治理确认，不存在预置真实人员、审批号或公告数据。

访问范围分别为公开、登录、名册已核验且未撤销、委员会成员、明确授权账号。列表过滤、总数、详情、历史版本、附件与账号通知均使用服务端范围校验；匿名或未经授权的文章、版本及附件返回404。历史版本同时受当前公开范围和历史版本原范围限制。公共MCP及私有插件均未获该API写入、敏感读取或审核权限；标准公共页面入口仍可按普通匿名访客权限使用。不得通过插件令牌绕过站内鉴权。

## 接口

- `GET /api/announcements`、`GET /api/committee-documents`：`q,category_id,effect_status,page,page_size`；列表仅摘要、编号、日期等。
- 上述资源 `/:id`、`/:id/versions`、`/:id/attachments/:attachment_id`：授权详情、往期正式快照、附件；下载默认二进制，`?format=base64` 使用同站已有自动认证JSON客户端。
- `GET /api/announcements/important?limit=5`：只返回可见、尚未到期的重要已发布公告摘要。
- `GET /api/publications/categories?kind=announcement|document`：可见类别。
- `GET /api/publications/notices`、`PUT /api/publications/notices/:id/read`：账号站内通知；实际已公布重要内容，版本级已读记录；撤回、归档、到期或权限丧失即从通知移除。
- `/api/publications/admin/:kind`：GET列表、POST创建；`/:id` GET详情、PUT草稿修改；`/:id/action` POST动作；`/:id/versions`、`/:id/audit` GET；`/:id/attachments` POST及`/:attachment_id` GET/DELETE。
- `POST /api/publications/admin/run-scheduled`：主任或常务副主任以站内 JWT 触发到期发布，供纯 Pages 部署在未挂 Worker cron 时兜底；仍要求 `PUBLICATIONS_SCHEDULER_ENABLED=true` 及现行政策校验。
- `/api/publications/admin/categories`：GET、POST，`/:id` PUT；`GET /api/publications/admin/summary`：各状态真实计数和实际最近发布记录。

写操作采用 UUID 幂等键、现行 EditorProvider 的标准 `If-Match: "revision"`（创建无旧revision），数据库活动角色、会话撤销、实际行revision均作为原子变更条件；发布、审计和回执同事务。标题/摘要/正文为纯文本 Markdown，禁止 HTML、外部自动加载链接、敏感凭据 URL；站内链接仅允许安全相对路径。附件仅小型PDF、UTF-8纯文本、PNG、JPEG，单件256 KiB，最多四件；验证格式与字节，强制下载，禁止可执行预览。已发布快照保留原作者审定正文、附件和关联；编辑草稿不改变已公布版本。关联对象按实际权限过滤，不自动修改目标公文效力。历史快照保留原始效力值，当前替代关系可单独呈现。

## 定时发布与上线

Worker 现有 `scheduled` 入口已接入 `runScheduledPublications`。定时使用数据库到期状态及 CAS，严格核对配置内容SHA、签发角色、独立审核角色和真实正式文件决议；同一时刻多次执行不会重复发布。网页GET不会触发发布，也不依赖访问者。生产 Pages 不自行执行 Worker cron；必须先部署、登记连接同一 D1 的受控 Worker 定时触发器、在隔离数据中验证实际调度，再经批准配置 `PUBLICATIONS_SCHEDULER_ENABLED=true`。纯 Pages 部署可由已授权主任调用 `POST /api/publications/admin/run-scheduled` 作为兜底。在未部署/未验证时不应开启。仓库独立 Worker 配置声明每日 UTC 03:00（北京时间 11:00）的留存调度；此声明不代表生产已经安装。公告定时发布仍须单独获准并选择符合实际发布要求的调度频率；本次不启用公告定时发布、不创建任何真实公告、文件或决议。

迁移前对既有数据库与目标绑定完成核对，并保留受控回滚点；不得回滚删除已受理的真实历史。先以隔离 SQLite/D1 校验双入口、权限、迁移重复与快照一致，再由部署负责人按正式授权执行远端迁移和发布。
