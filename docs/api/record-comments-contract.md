# 雁过留声：在线评注接口

在线评注独立于史事正文、史评、权利工单和委员会文件。仅经实际授权、真正公开的史事开放；投稿不自动公开，审核不能代替编纂宪章对事实、人格、隐私和名誉的保护义务。没有正式政策、可信身份核验、独立审核和可执行的保留清理机制，不开放真实受理。旧浏览器本机评注在此变更中不读取、不迁移、不上传、不删除。

## 部署前置

1. 在隔离环境先执行 `worker/migration-record-comments.sql`；该附加迁移重复执行安全，仅建立评论、加密正文状态、审阅事件、幂等动作及限流数据，不改旧表。新建库 `worker/schema.sql` 同构。由负责人批准并核对实际生产迁移后才可发布 API。
2. `RECORD_COMMENTS_DATA_KEY`：独立随机 32 字节（64 位小写十六进制），只配置在安全环境，不能进源代码、客户端、公开日志。正文、拒绝理由 AES-GCM 随机 IV 认证加密，摘要、伪名和频率记录使用域隔离 HMAC；真实提交者账号仅保存在私有服务端关联中。
3. 真实批准 `RECORD_COMMENTS_POLICY_APPROVED=true`、`RECORD_COMMENTS_RETENTION_APPROVED=true`，以及 `RECORD_COMMENTS_POLICY_SHA256` 为以下**实际正式批准**内容的 UTF-8 SHA-256，数组去重按数字升序、JSON 压缩且键顺序固定；`RECORD_COMMENTS_POLICY_JSON` 配置对应 JSON。禁止把合成测试政策作为生产授权。

```js
JSON.stringify({
  notice_version, // 当前获准告知版本
  privacy_notice, // 真实数据用途、访问范围、署名、先审后发、撤回及保留规则
  approved_policy_reference, // 真实决定及依据索引
  retention_days, // 1–3650，由实际决定确定
  moderator_user_ids, // 真正获准审核人员账号编号
  verified_author_user_ids, // 仅经实际独立身份核验及政策批准的非名册账号，可为空
});
```

4. `RECORD_COMMENTS_ENABLED=true` 另行启用；实际账号仍有效且至少有一名获准 Reviewer 及以上在职审核员，提交人须已由班级名册核验，或属于同一正式批准政策中的其他已核验账户，并存在独立于提交人的在职审核员。账号显示名、注册成功或角色自报不等同于实际身份验证。没有合法运营条件保持关闭。
5. 年满十四周岁只接受当事人明确自报、针对当前政策的同意（不额外收集出生日期、真实姓名或身份证件），适用条件仍须由上述政策正式核定。未满十四周岁或不能确认者，现阶段没有另行获准的自动监护评注机制，不采集/持久化其评注，不影响依法经现行权利保障真实监护及人工路径行使权利。不得把自行勾选或合成数据解释为已获监护人认可。
6. 留存期限从收录开始明确，过期内容立即退出读接口。实际部署须配置/核验定时清理，独立 Worker 的 `wrangler.toml` 声明每日 UTC 03:00（北京时间 11:00）的调度。实际部署与批准独立；定时执行须再次验证完整的已批准评注政策、摘要、留存标志与数据密钥，单一留存标志不授权删除。即使关闭接收，只要原政策仍精准有效，也可实施定期清理；`POST /api/record-comments/admin/maintenance` 只允许获准 Chairperson 层级真实维护。撤回即清除正文和理由密文；保留仅最小状态/事件编号/必要审计至批准期限。删除关联史事时评论及从属事件按外键级联清理，既有史事删除审计按原规范保持，不将评论保留理由作为拒绝权利申请的依据。

## 接口契约

所有接口使用 `private, no-store`。公开读仅允许已审定、零级、至少一个已发布可读版本且不存在非公开/未发布替代版本的史事，不依赖管理等级或浏览器已有权限；其他史事与不存在史事统一 404。权限、史事公开状态、版本修订及身份/会话在实际 D1 查询及写事务中进行检查。敏感字段、账户编号、联系方式、完整审核记录均不进入公开投影；所有写入为站内已验证会话，不开放公开或私有 MCP 工具写入。纯文本通过原生文本渲染即可；明显联系方式/身份号码不允许提交，规则不声称能自动发现全部不当内容，必须独立核查。

- `GET /api/record-comments?record_id=N&page=1&page_size=20`：`{enabled,posting_open,policy_approved,moderation_enabled,notice_version,privacy_notice,items,total,page,page_size}`。每项仅 `{id,author,text,created_at}`；仅实际已经审定且政策仍匹配的公开评注。`author` 为按史事、账号独立派生的服务端中性伪名，不公开真名、账号、考号或存在同名第三方的身份，不能由用户填写。其他录入状态不公开。
- `POST /api/record-comments`：`{record_id,text,age_confirmed_14_plus:true,consent:true,notice_version}`，`Idempotency-Key` 随机 UUID，纯文本最长 1200，禁止任意署名字段。201 正式登记为 `pending`；完全相同幂等重试200；改变正文/史事/政策409。返回 `{id,record_id,author,text,status,reason,created_at,updated_at,revision}`。未经真实审核不公开；应明确页面反馈为已收录待审核，而非已公开。未配置503、拒绝身份/年龄403、同源失败403、超限429。服务端每本人每10分钟5次、全站100次原子限频，不采集IP或设备指纹；单个已限流账号不能继续消耗全站总限额。
- `GET /api/record-comments/mine?record_id=N&page=&page_size=`：只限本人账号及仍符合公开史事范围的自有记录，分页相同，`{items,total,page,page_size,can_post}`。拒绝理由只对本人和获准审核员显示，不包含内部个人资料。已撤回正文清除。
- `POST /api/record-comments/:id/withdraw`：空JSON对象 `{}`、`If-Match:"<revision>"`、随机 `Idempotency-Key`，仅本人；即使对应史事此后变为非公开、发布停止或加密数据密钥暂不可用，持本人原工单编号可撤回，响应只 `{id,status:'withdrawn',revision}`。错误状态和重放不泄密，也不得执行他人撤回。撤回不是删除史事。
- `GET /api/record-comments/admin?status=pending&page=&page_size=&record_id=`（record_id 可选）：经正式政策明确登记并且仍符合 Reviewer 或以上的独立审核角色。有 `{items,total,page,page_size,can_moderate,statistics:{pending,approved,rejected,withdrawn,active}}`。项目只投影所需评注、状态、伪名和拒绝理由，`can_moderate` 每项由实际权限判断；自己提交不得审核，只在当期政策、待审和仍公开史事条件满足时办理。
- `PUT /api/record-comments/admin/:id`：`If-Match:"<revision>"`、随机 `Idempotency-Key`、`{action:'approve'|'reject',reason?,review_confirmed?}`。批准须明确 `review_confirmed:true`，由真实独立核验者确认已核查适当性、个人信息、身份冒充等；拒绝须填写公开给提交人的非敏感理由。原始状态、实际会话、角色、史事公开条件在同一更新事务中校验；评论、事件和幂等记录一起提交，失败不留下虚假办理。拒绝或撤回均不进入公开列表。
- `GET /api/record-comments/admin/config`：仅获准审核者或 Chairperson，返回上述 `enabled,posting_open,policy_approved,moderation_enabled,notice_version,privacy_notice`；该接口只读，不把前端配置状态当成真实授权，不泄露批准人列表或密钥。

所有生产政策、运营开启、实际监护机制和真实保留清理仍需正式批准及实际验收；开发、合成测试和静态前端上线不等于实际用户评注已开放。
