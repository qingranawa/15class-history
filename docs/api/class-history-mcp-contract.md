# 班史 2.0 MCP API 契约

本文件以当前 `main` 的 Worker API、Pages Functions 镜像及 MCP Site 源码为准。适配器只能调用 `/api/*` 业务 API；不得直接读写业务 D1，不得从静态 `data.js` 回退，也不得以 Site 用户绑定替代 API 的角色、访问等级和资源所有权检查。Worker 与 Pages Functions 必须保持同一条路由与权限语义。

生产状态、部署提交和真实 ChatGPT 调用结果由独立 MCP Site 适配器仓库的 `docs/feature-parity.md` 记录；本地测试不代表已部署。

## 认证与授权

- 网站会话使用现行 JWT；MCP 限定凭据使用 `hpc_<64 位小写十六进制>`。数据库只保存其 SHA-256 摘要。每次请求验证凭据存在、未撤销、未过期、请求 scope 合法，并重新读取账号 `is_active`、角色和访问等级。
- 禁止无凭据回退。凭据失效返回 401；scope 或业务权限不足返回 403；不可见或不存在的受限内容按 API 规则返回 404；并发冲突返回 409 及 `currentRevision`；缺少写入幂等键返回 428；无效参数返回 400。客户端应保留 API 的错误类别，不把 4xx 伪装成成功或普通服务故障。
- 新增 `editorial:read/create/update/delete` 与 `roster:read/write` scope。为保留已发放的 MCP 凭据，现有 `records:read/create/update/delete` 分别兼容相应 `editorial:*` 范围，`users:read` 与 `users:role` 分别兼容 `roster:read/write`。兼容只延续原有授权，不提升网站角色或访问等级；其他 scope 不自动扩权。
- 记录和人物/素材/栏目/年表/名册/账号/配置 API 按具体方法和路径映射 scope。未映射路由默认拒绝。scope 是凭据上限，API 的当前角色、所有权和等级仍是最终权限边界。
- MCP Site 还要求 `oai-authenticated-user-id` 与唯一配置的 Site owner ID 一致，并核对 Bearer 对应的班史账号。此绑定限制 Site 会话，不构成多用户逐人授权。Site 注入身份头的生产信任边界须单独验收。

## 班史 2.0 路由覆盖

| 业务                   | API 路由                                                                                                       | 写入权限与边界                                                                                                                                                                                                                          |
| ---------------------- | -------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 史事查询               | `GET /records[/:id]`                                                                                           | API 按角色、访问等级、作者、状态过滤；未登录仅可读公开已发布内容                                                                                                                                                                        |
| 史事访问等级           | `PUT /records/:id`，请求体仅含 `accessLevel`（0–6）                                                            | 独立插件工具 `list_record_access_levels` 仅返回管理所需字段，`set_record_access_level` 使用当前 revision、幂等键和明确的史事管理请求头。API 重验 SupervisorGeneral 及以上角色，保留审核状态并写入审计和同步阅读版本。用户等级仍为 0–5。 |
| 史事主记录             | `POST /records`、`PUT/DELETE /records/:id`                                                                     | 创建/编辑/删除分别要求对应 `records:*` scope；继续由 API 校验角色、作者和等级                                                                                                                                                           |
| 投稿审核发布           | `POST /records/:id/submit-review`、`POST /records/:id/review`                                                  | 作者提交本人稿；Reviewer 及以上审核；通过同时发布原文版本，退回保留稿件供修改                                                                                                                                                           |
| 原文与阅读版本         | `GET/POST /records/:id/versions`、`GET/PUT/DELETE /record-versions/:id`、`PUT /records/:id/default-version`    | 新增/管理版本由管理角色 API 校验；子版本等级不得低于母史事；原文不得删除或独立更新；默认指针只指向当前可读的已发布版本                                                                                                                  |
| 史事关系               | `GET/POST /records/:id/relations`、`DELETE /relations/:id`                                                     | 两端史事都须存在且对操作者可见；撤销关系带关系 revision                                                                                                                                                                                 |
| 人物                   | `GET/POST /characters`、`PUT/DELETE /characters/:id`                                                           | 创建/编辑由 DraftWriter 及以上；删除由 SupervisorGeneral 及以上且 Lv.5；有关联的人物拒绝删除                                                                                                                                            |
| 素材                   | `GET/POST /materials`、`PUT/DELETE /materials/:id`、`PUT /materials/:id/decision`                              | 投稿需登录；修改按本人/管理角色；删除按本人/管理员和角色；采纳决定需 MaterialCollector 及以上                                                                                                                                           |
| 委员会史               | `GET/POST /committee-history[/:id]`、`PUT /committee-history/:id`                                              | 管理角色、访问等级与关联史事由 API 校验；状态支持 `draft/published/withdrawn`；无硬删除路由                                                                                                                                             |
| 人物列传               | `GET /biographies`、`GET/POST /biographies/me`、`GET /biographies/:id/revisions`、`PUT /biographies/:id`       | 创建本人列传须完成班级身份认证；本人编辑与委员会管理编辑分开校验；状态支持 `published/hidden/withdrawn`；无硬删除路由                                                                                                                   |
| 专题史                 | `GET/POST /topics`、`PUT /topics/:id`                                                                          | 管理角色、等级、发布状态及专题内史事关联由 API 校验；状态支持 `draft/published/withdrawn`；无硬删除路由                                                                                                                                 |
| 大事年表               | `GET/POST /timeline`、`DELETE /timeline/:id`                                                                   | 来源只允许史事或委员会史；移除仅设置 `removed_at`，保留来源；新建/更新/移除都有 revision                                                                                                                                                |
| 纪念日                 | `GET /commemorations`、`GET /commemorations/today`、`POST /commemorations`、`POST/PUT /commemorations/:id`     | API 校验管理角色、日期、访问等级及史事/专题关联；停用用 `enabled=false`；没有按 ID 的 GET 或删除路由                                                                                                                                    |
| 用户、角色、等级、停用 | `GET /users`、`POST /auth/register`、`PUT /users/:id/role`、`PUT /users/:id/access-level`、`DELETE /users/:id` | 用户管理层级、Lv.1 班级身份、同级限制和软停用由 API 校验；用户名列表剔除名册敏感字段                                                                                                                                                    |
| 班级身份名册           | `GET /roster/meta`、私有管理 `GET /roster`、`POST /roster`、`POST /roster/:examNo/revoke                       | character`                                                                                                                                                                                                                              | SupervisorGeneral 及以上；MCP 不返回名册列表或激活凭据，只提供绑定 Site 的私有表单 |
| 当前身份、密码         | `GET /auth/me`、`PUT /auth/password`                                                                           | 本人身份和密码由 API 校验；密码经私有表单输入，不进入模型参数或 MCP 操作记录                                                                                                                                                            |
| 审计、系统配置         | `GET /logs`、`GET/PUT /config`                                                                                 | 审计和配置按现有管理角色校验；配置 revision 来自 `update_config` 审计记录                                                                                                                                                               |

未发现 `/api/comments` 路由，因此不开放评论读写工具；分享图、下载及其他仅在浏览器执行的能力也不冒充 API 功能。史事本身没有撤回审核或发布撤回 API，MCP 不将硬删除伪装成撤回。栏目和子版本按其现行状态字段执行撤回。

`PUT /records/access-level` 虽为网站批量管理路由，但当前不开放 MCP：它会影响多条史事。插件通过单篇等级工具逐条携带修订号和幂等键，网站批量操作也逐条提交。插件凭据签发/撤销、登录会话撤销、登录和激活也不属于日常 MCP 业务工具；不得从 MCP 暴露会改变现有认证状态的入口。名册明细只能通过受限管理页面处理。

## 版本、幂等和数据联动

- `POST /records` 创建主记录、`record_versions.is_original=1` 原文版本和 `record_default_versions` 指针；原文中的 `body/notes/commentary` 分别对应主记录 `content/notes/honorific`。提交审核、通过、退回以及史事编辑通过同一业务路由同步主记录和原文版本状态与字段。
- 原文版本只能由史事 API 修改。独立 `PUT /record-versions/:id` 对原文返回 409；这样避免主记录内容、史评、注释和阅读版本分离。其他阅读版本拥有自己的 revision、状态、等级和字段。删除当前默认的非原文版本时，API 先将指针恢复到原文，再删除版本。
- 史事删除通过 API 清理默认指针、阅读版本、人物/专题/史事关系及可联动 JSON 引用；年表只软移除来源映射。人物若仍被名册、列传、史事或委员会史引用，API 返回 409，不产生悬空人物 ID。
- 插件凭据的写请求使用 16–128 位安全 ASCII `Idempotency-Key`。MCP 统一以 `operation_id` 作为该键；重复键同请求只回放完整已保存响应，异体请求返回 409。若失败、超时或已完成但原响应未保留，返回 409 并提示真实读回核对，绝不自动再次执行业务写入。账号身份、scope、当前角色、访问等级和所有权在回放前重检。MCP 的 Site 本地操作账本只按 Site owner 隔离；业务幂等权威是 API。
- 更新/删除带 `If-Match: "<revision>"`。版本、角色、等级、配置和关系使用各自 API 返回的当前 revision；过期值返回 409 `currentRevision`。创建史事及年表首次 upsert 使用 `If-Match: "0"`。冲突后重新读取并以新的 operation ID 提交合并结果。
- 史事 revision 由主记录字段维护；人物、素材和系统配置 revision 从相应追加审计记录派生。此历史登记模式不依赖新的业务表；认证加固版本另须执行一次性会话与幂等日志状态迁移。审计表作为 revision 的权威来源，不得从 MCP 直接写入。
- 5xx 或处理进程在操作账本完成前失败时，写入结果按不确定处理；客户端不得生成新键盲目重试，可使用相同参数和键读取完整已完成回执；无法确认时必须先核对业务记录与审计，不得自动重新执行。

## 2.0 内容字段

- 史事：`content` 是正文，`honorific` 是评语/史称，`notes` 是注释、来源或背景。史官曰、史臣曰等论赞写在正文，以 `[=]史臣曰……[/=]` 标记；史称写 `honorific`，不混入正文。
- 阅读版本：`body`、`notes`、`commentary` 分别是版本正文、注释、评语。原文版本 `commentary` 映射至史事 `honorific`；其他版本独立维护。
- 委员会史：`body`、`notes`、`commentary`、`event_date`、人物和史事关联分别维护；`commentary` 是委员会史评语，并非史事 `honorific`。
- 列传：人物归属须由名册核验；正文只填 `body`，关联史事使用 `relatedRecordIds`。
- 专题：简介填 `summary`，成员通过 `recordIds` 维护；排序按 `sortMode`。
- 年表：条目包含来源类型/ID、摘要、重要度和排序，不复制来源史事正文。
- 纪念日：说明填 `description`，`relatedRecordIds` 与 `relatedTopicIds` 只引用 API 可见的实体。
- 正文解析器以 `history/js/ui/reading-content.js` 为准，支持 `[b]…[/b]`、`[l]…[/l]`、`[=]…[/=]`、`[poem]…[/poem]`、Markdown `**粗体**`、反引号行内代码、安全 HTTP/HTTPS Markdown 链接及换行。错误闭合标记显示为原文本；不得编造其他 HTML/标签能力。
- 人物首次出现用人物档案全名或规范称谓；教师采用“科目＋姓＋老师”。史事日期用实际发生日期 `YYYY-MM-DD`，不详留空；`grade` 用实际学期；`type` 仅用 `zhengshi/waishi/xishi`。

## 验收要求

Worker 与 Pages Functions 需在相同隔离 D1 上验证路由、可见 ID、状态、版本字段及错误分类一致；测试包括角色与 Lv.0–5、账号停用、凭据过期/撤销/错误 scope、不同操作者隔离、读写冲突、同键回放、原文同步、默认版本指针、关联清理、隐藏/撤回过滤、分页和隐私脱敏。线上部署和真实 ChatGPT MCP 调用另行验收，不以本地测试替代。

## 委员会公告、文件与通知

公告和文件拥有独立草稿、审议、正式发布、定时、效力与附件流程。站内授权管理入口为
`/admin?tab=announcements`、`/admin?tab=documents`；账号通知入口为 `/account`。
现有公开 MCP 的 `open_history_section` 增加固定网址入口，不请求公告、文件或通知明细，不判定任何正式审批权限，不更改工具数量、scope 或凭据。
公告与文件管理 API 仅接受其规定的站内会话及服务端授权；不将草稿、审议、正式发布、效力变更、受限通知或附件注册为公开或私有 MCP 写入工具。
即使管理入口可被发现，访问也须由站内会话与服务端权限逐次验证。现有身份、安全 scope 和审计机制保持不变。
