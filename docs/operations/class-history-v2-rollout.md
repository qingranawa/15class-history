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

## 静态资料边界

仓库 `history/data.js` 仍含 16 条公开旧档案，不能直接把 `history/` 当 Pages 发布目录。现在提供两个明确分离的构建配置：

- `npm run build:pages:development` 输出 `dist/development/`，保留 16 条公开档案，供本地开发使用。不得作为已启用非零记录等级的生产 Pages 产物。
- `npm run build:pages:release` 输出 `dist/release/`，复制 Pages 文件时将 `data.js` 替换为空数组壳，旧档案计数必须为 0；输出发布清单和 `RELEASE-ARTIFACT-APPROVAL.txt`。构建期间会扫描最终目录，扫描失败或静态档案不为空时命令失败。SQL、SQLite、导入材料在 `history/` 之外，不会复制进 Pages 输出。
- Cloudflare Pages 的发布构建命令必须使用 `npm run build:pages:release`，产物目录设为 `dist/release`；继续直接发布仓库根或 `history/` 会暴露旧 `data.js`，不算完成整改。

Worker 与 Pages Functions 写入史事非零访问等级必须同时满足 `ALLOW_RESTRICTED_RECORD_ACCESS="true"` 和 `PUBLIC_ARTIFACT_RELEASE_APPROVED="true"`；缺失/其他值一律返回 409。两项运行时门槛默认均关闭。本次开发不改生产绑定。发布前应核对 Pages 已部署的 `dist/release`，比对 `RELEASE-ARTIFACT-APPROVAL.txt` 的清单摘要，再由维护人分别显式设置两项门槛；发布标记不证明 D1 已迁移。

启用门槛前，生产维护人仍须在隔离副本和生产变更窗口内完成以下核对：备份 D1；确认全部 16 条旧档案及生产 D1 原有史事均已完整迁移，逐条比对正文、注释、评语和总数；确认迁移后原文版本完整且名册为空；用 release 构建发布空回退壳并再次扫描部署产物；确认历史页面在 API 失败时没有旧静态内容回退；再分别验证 Worker 与 Pages Functions 的 Lv.0 列表、详情、搜索/筛选、关系列表、年表、专题、纪念、统计和导出不会返回受限记录或其计数。任一行数、正文、版本、关系或产物检查不一致，或 API 故障时仍显示旧副本，都必须保持两项门槛关闭且不得发布非零记录等级。当前工作没有访问生产 D1/Pages；因此不能确认上述条件，也不能启用运行时门槛。

Pages 公开目录禁止放入 SQL/SQLite/数据库转储、CSV 名册、激活凭据或导入备份。`npm run check:public-artifact` 检查当前源码目录并在临时目录重复构建 development/release 产物；release 必须保留空回退壳、无旧档案且发布清单可重复。该检查不会访问线上，也不能证明生产 D1 或已部署 Pages 与清单相符；运行时门槛启用仍须维护人按上述步骤人工核验。

## 编纂工作台浏览器验收

本地先用 `python3 -m http.server 8765 --directory history --bind 127.0.0.1` 提供静态文件，再运行 `npm run test:editorial-workflow` 做 Chromium 工作流验收。安装 Playwright 浏览器后，`npm run test:editorial-cross-engine` 会用同一套合成 API 工作流依次运行 Chromium 与 Firefox。仓库的 `Editorial browser engines` GitHub Actions 工作流也会在相关 PR 文件变更时安装两种浏览器并执行该命令。本地当前环境的 Firefox 尚未验证通过；CI 路径提供可复现的跨引擎验收，不代表本地 Firefox 已通过。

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
