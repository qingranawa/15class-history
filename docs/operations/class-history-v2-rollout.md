# 班史 2.0 部署与迁移

**前端更新**：下文旧目录、旧构建命令与 Playwright 实践为当时回执。当前仓库仅保留 React 前端，构建及隔离验证应按 [React Pages 构建](react-pages-build.md) 执行。后端、隐私审查及历史迁移记录不由本次前端重构改变。

本次开发不连接生产 D1、Cloudflare Worker 或 Pages，不执行部署，也不导入真实班级名册。

## 隔离数据库演练

1. 在隔离的 D1 数据库建立当前 `main` 的旧版 schema，并放入合成记录。
2. 备份该隔离数据库，然后运行 `worker/migration-class-history-2.sql`。
3. 再备份一次并运行 `worker/migration-roster-management-safety.sql`，增加账号/名册修订号、幂等写入字段、集合版本表和年表映射软移除标记。此迁移只适用于已完成 2.0 迁移的旧 schema；不要在已含这些列的新 schema 上重跑。
4. 再备份一次并运行 `worker/migration-default-reading-version.sql`，为每条已迁移史事将“原文”设为显式默认版本；后续新建原文时由触发器初始化默认值。
   随后备份并运行 `worker/migration-roster-character-bindings.sql`。该迁移只创建空的核验表，不会根据姓名猜测人物归属或改写已有列传。
5. 核验旧史事和用户的 `access_level` 均为 0；原正文、注释和评语应完整复制到名为“原文”的阅读版本，且 `record_default_versions` 指向该原文。
6. 检查 `class_roster` 为空，委员会成立纪念为 2026-04-02 且已启用。
7. 对错误输入或迁移失败做恢复演练：保留失败前快照；检查 `PRAGMA table_info(...)` 与 `sqlite_master` 确认哪些 DDL 已完成；从快照恢复，或仅补跑尚未执行的语句。迁移含 `ALTER TABLE`，不得盲目整份重跑。

## 密钥注入

Worker 运行环境应通过 Cloudflare secret binding 提供 `JWT_SECRET`，不要将认证签名值放入 `wrangler.toml` 的明文变量、仓库文件、日志或命令历史。配置 secret 前，维护人须先从部署配置中移除同名明文变量，再在目标 Worker 执行 `wrangler secret put JWT_SECRET` 并从安全终端输入新值；Pages Functions 如单独部署，也要在对应环境设置加密变量。生产密钥的轮换须由维护人另行安排，本开发分支不会读取、使用或轮换生产值。

名册激活凭据还依赖独立的 `ROSTER_CREDENTIAL_SECRET`（至少 32 字节），在启用名册导入前须通过目标 Worker/Pages 的 secret binding 安全设置。不能在本地测试值、仓库、审计、MCP 操作状态或页面静态文件中复用生产密钥。未完成迁移或缺少该 secret 时，名册导入默认返回拒绝状态。

## 发布前检查

- 先在隔离环境完成迁移、恢复、Lv.0–5 访问矩阵、重复绑定、凭据原子消费、列传所有权、版本继承等级和列表/详情/关系列表/统计检查。
- 核对 Worker 与 Pages Functions 的 API 行为一致，并确认所有新表已迁移。
- 真实名册需由授权人员另行导入；不要把姓名或激活凭据加入 Git、静态产物或工单。
- MCP 服务不在此仓库中；部署方需先确认其位置，并确保它只调用相同的服务端策略 API。
- 人物归属由具备 Lv.5 的名册管理员核验，不能核验本人；核验前应独立确认人物档案与名册身份，姓名一致只是必要条件。人物改名与删除也要求 Lv.5，以免通过操作结果探测受限关联；其他人物字段沿用原权限。迁移不自动认可旧列传的关联：名册页显示待核对的关联，已失效身份的旧关联可由管理员在列传管理中解除。核验、纠错及其修订会保留审计记录。
- 列传修订按快照记录的访问等级过滤；缺失或无效等级的旧快照不会通过接口返回，原始记录保留。确需恢复时，应先在隔离副本中核对并制定经授权的纠正方案。
- 完成桌面和窄屏浏览器验收后再安排生产发布。本分支不包含部署操作。

## 当前静态资料与预检边界

仓库旧 `history/` 页面和 data.js 静态回退已移除。两种兼容本地/CI 构建命令 `npm run build:pages:development`、`npm run build:pages:release` 均执行严格 React 构建并暂存验证过的同一 React 产物；正式 Pages 输出为 `frontend/dist`。生产档案只由服务端 API 授权返回，禁止 SQL/SQLite 转储、真实名册、凭据和备份进入公开制品。

非公开记录写入须满足两个运行时门槛 `ALLOW_RESTRICTED_RECORD_ACCESS` 和 `PUBLIC_ARTIFACT_RELEASE_APPROVED`；迁移之前须完成隔离备份恢复、数据完整性、版本继承和权限矩阵验证，生产启用须授权。现行制品检查见 [React Pages 构建](react-pages-build.md)；生产数据库迁移、门槛设置与上线状态分别以实际环境记录核验。

启用门槛前，维护人仍应备份并核对生产 D1 全量原有史事、旧档案迁移、正文/注释/评语、记录总数、原文版本及名册状态；检查实际部署的 React 制品与发布清单、API 失败时无旧档案回退、Worker 和 Pages Functions 的公开列表、详情、搜索/筛选、关系、年表、专题、纪念、统计、导出均不会返回受限记录或其计数。任何差异均应停止开启门槛。迁移验收及生产核验须分别取得实际环境证据。

## 编纂工作台浏览器验收

`npm run test:editorial-workflow` 与 `npm run test:editorial-cross-engine` 通过 React Playwright 套件运行隔离合成数据验证。安装所需浏览器后按配置执行 Chromium、Firefox 和 WebKit；测试入口为 React 服务，结果以实际运行报告为准。

## 紧急补迁移：旧写入路径未创建原文版本

若前台详情与待审核列表均出现空正文，但旧 `records.content` 非空，先核对实际生产 API 与 D1 绑定（Worker、Pages、MCP 必须使用同一服务与数据库）。检查候选记录：

```sql
SELECT r.id, r.status, r.access_level, length(r.content) AS legacy_body_length
FROM records r
WHERE NOT EXISTS (SELECT 1 FROM record_versions v WHERE v.record_id=r.id)
  AND NOT EXISTS (SELECT 1 FROM record_default_versions d WHERE d.record_id=r.id)
  AND r.status IN ('approved','draft','pending_review','rejected')
  AND length(COALESCE(r.content,''))>0;
```

仅在维护人备份生产 D1、逐条核验候选确属旧路径遗漏（非故意撤回、非权限隔离）并确认已有默认版本迁移后，执行 `worker/migration-repair-missing-original-versions.sql`。该补迁移不修改 `records`、既有版本或默认选择；完全没有版本且旧正文非空的候选将建立原文，继承母记录等级，已发布稿建立 published 版本，未发布稿建立 draft 版本；原文默认版本由已有触发器建立。重复执行不覆盖已有数据。有其他版本或异常默认指针的记录需要单独核对，不能自动修复。运行后再次检查上述候选为空，并核对每条恢复记录原文、注释、评语、状态、等级与默认指针，分别验收两套 API 的已发布详情、审核列表和访问等级隔离。

MCP 必须使用现行受授权的 POST /api/records（在同一批处理中建立原文版本）及审核接口，不得通过旧服务或直接写 D1。若 MCP 写入后仍产生孤立史事，应暂停该写入路径，核对适配器部署版本及目标后修复；仅补历史数据不能证明适配器已修复。禁止通过返回旧字段、取消清空或放宽版本权限来掩盖故障。

## 史事编辑与 Lv.6 迁移

史事管理请求通过 `X-Record-Management: true` 声明管理场景。服务端从当前账号读取委员会角色，只有总监制委员及以上可据此访问史事 Lv.0–6。普通阅读继续按原有内容访问规则处理。编辑接口使用 `If-Match` 和 `Idempotency-Key`，审核状态通过独立审核流程变更。

管理工作台的批量等级调整逐条提交修订号和幂等键。遇到冲突或响应未确认时停止后续写入，重新读取并核对已保存的条目。旧批量接口同步递增修订号，并仅为实际更新的记录写入审计。

发布前须建立并验证可恢复的 D1 迁移前备份，在隔离副本将 `worker/migration-record-access-level-six.sql` 整份作为一个 D1 migration 演练。生产操作也必须通过 Wrangler 的 D1 migration runner 将该 SQL 作为单个 migration 执行；Wrangler 会在任一语句失败时回滚该 migration，且应用后会捕获备份。此仓库当前未配置 `migrations_dir`，因此维护人执行前须将已审核的整份 SQL 放入该 D1 数据库实际使用的迁移目录并确认它是唯一待应用的 migration；不得将它拆成多个调用或直接用 `d1 execute` 冒充 migration transaction。迁移前已验证的恢复点仍不可省略。

迁移重建史事及其依赖表，保留记录、版本、默认版本、关系、专题及其自增序列；同时完整搬迁外部 `comments` 表（包括软删除字段和唯一键），保留其自增高水位、`idx_comments_record` 与 `ON DELETE CASCADE`。重建 `records_revision_after_update`，确保未显式改修订号时只递增一次；重建原文默认版本触发器。隔离演练必须用精确生产评论 DDL、非零评论与已软删除评论，核对评论内容、约束、索引、序列、两种修订更新、默认原文触发器、删史事级联、行数和 `PRAGMA foreign_key_check`。这些检查通过后，旧应用可继续访问保留的旧字段；新接口依赖 `records.last_mutation_token`，所以必须先完成整份数据库迁移并验收，再发布新接口。

迁移文件失败时依赖 Wrangler 的单 migration 回滚，随后核验原表、触发器和 `PRAGMA integrity_check`。若迁移成功但验收失败，在新接口发布前停止发布，并使用迁移前已验证的备份恢复；不得用手写逆向 SQL 重建旧 schema。新接口已接收写入后，恢复备份会丢弃迁移后的写入，必须先停写并核对这些写入，再由维护人批准恢复方案。

非公开等级写入仍受前述发布门槛控制。启用前须完成公开产物和数据隔离核验，由维护人按既有流程授权配置。此项代码变更不修改生产配置。
