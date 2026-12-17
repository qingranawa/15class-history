---
last_updated: 2026-05-24
updated_by: superpowers-memory:rebuild
triggered_by_plan: null
---

# Glossary

- **正史 (zhengshi)** — 班级正式历史事件记录。→ `frontend/src/features/records/`
- **外史 (waishi)** — 班级非正式/课外事件记录。→ `frontend/src/features/records/`
- **戏史 (xishi)** — 班级搞笑/戏剧性事件记录。→ `frontend/src/features/records/`
- **稿件 / 史事记录** — 数据库中一条历史事件。→ `functions/_lib/routes/records.js`
- **素材资料** — 用户投稿的参考材料，经整理后供执笔委员写史用。→ `functions/_lib/routes/materials.js`
- **人物档案** — 班级成员和教师的信息档案。→ `functions/_lib/routes/characters.js`
- **status 字段** — 稿件/素材在审核流程中的状态标识，控制可见性和可操作性。→ architecture.md §Key Object FSMs
- **执笔委员 (DraftWriter)** — 编写史事稿件、提交审核的角色。→ `worker/src/utils.js` ROLE_LEVELS=2
- **执书委员 (MaterialCollector)** — 整理用户投稿、管理素材状态的角色。→ ROLE_LEVELS=1
- **审定委员 (Reviewer)** — 审核稿件、通过/驳回的角色。→ ROLE_LEVELS=3
- **总监制委员 (SupervisorGeneral) / 总副监制委员 (DeputySupervisor)** — 管理所有内容 + 下级账号。→ ROLE_LEVELS=4
- **主任委员 (Chairperson) / 常务副主任委员 (ExecutiveDeputyChair)** — 最高委员会权限；服务端角色授权独立于 `users.access_level` 和班级身份绑定。→ `functions/_lib/utils.js` `ROLE_LEVELS=5`
- **班级身份** — 当前登录账户与 D1 `class_roster` 中本人名册条目的绑定；姓名、考号和一次性凭据由服务端验证，账户页从 `GET /api/auth/roster/identity` 读取。
