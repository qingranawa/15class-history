# 视觉参考登记：后台工作台与委员会史编辑器

当前静态参考登记保留以下 130 条历史与现行审核记录；按浏览器及渲染环境分别注册，同场景仅精确生效的单一参考。

| 参考组                                               | 浏览器与渲染环境            | 视口宽度（均高 900，浅深各一）     | 数量 |
| ---------------------------------------------------- | --------------------------- | ---------------------------------- | ---: |
| editorial-pr49                                       | 锁定 trixie 容器 / Chromium | 320、390、768                      |    6 |
| editorial-pr49-full                                  | 锁定 trixie 容器 / Chromium | 360、430、1024                     |    6 |
| editorial-pr49-matrix                                | Ubuntu Hosted / Chromium    | 375、430                           |    4 |
| editorial-pr49-matrix-diagnostic                     | Ubuntu Hosted / Chromium    | 320、390、768                      |    6 |
| editorial-pr49-firefox                               | Ubuntu Hosted / Firefox     | 320、375、390、430、768            |   10 |
| editorial-pr49-webkit                                | Ubuntu Hosted / WebKit      | 320、375、390、430、768            |   10 |
| editorial-pr66-chromium-dark-desktop                 | Ubuntu Hosted / Chromium    | 1440 仅深色                        |    1 |
| editorial-e9-chromium-light-desktop                  | Ubuntu Hosted / Chromium    | 1440 仅浅色                        |    1 |
| admin-pr81-pinned-mobile-tablet                      | 锁定 trixie 容器 / Chromium | 320、390、768                      |    6 |
| editorial-pr81-pinned-mobile-tablet                  | 锁定 trixie 容器 / Chromium | 320、390、768                      |    6 |
| admin-pr81-hosted-chromium-l2                        | Ubuntu Hosted / Chromium    | 320、375、390、430、768            |   10 |
| editorial-pr81-hosted-chromium-l2                    | Ubuntu Hosted / Chromium    | 320、375、390、430、768；1440 仅深 |   11 |
| admin-pr81-hosted-firefox-l2                         | Ubuntu Hosted / Firefox     | 320、375、390、430、768            |   10 |
| editorial-pr81-hosted-firefox-l2                     | Ubuntu Hosted / Firefox     | 320、375、430、768；390 仅浅       |    9 |
| admin-pr81-hosted-webkit-l2                          | Ubuntu Hosted / WebKit      | 320、375、390、430、768            |   10 |
| editorial-pr81-hosted-webkit-l2                      | Ubuntu Hosted / WebKit      | 320、375、390、430、768            |   10 |
| editorial-pr81-hosted-firefox-recapture              | Ubuntu Hosted / Firefox     | 390 仅深，独立稳定再采             |    1 |
| admin-pr81-pinned-full-l2                            | 锁定 trixie 容器 / Chromium | 360、430、1024                     |    6 |
| editorial-pr81-pinned-full-l2                        | 锁定 trixie 容器 / Chromium | 360、430、1024                     |    6 |
| editorial-pr81-hosted-chromium-light-desktop-recheck | Ubuntu Hosted / Chromium    | 1440 仅浅，最新独立稳定复核        |    1 |

PR #81 经项目负责人于 2026-12-29 21:53（UTC+8）明确批准两个 pinned-mobile-tablet 参考组的12个合成场景。官方运行 52529081661 的原始图像与比较记录保留。仅在精确相同的渲染环境、新批准源严格后代且场景匹配时，editorial-pr81-pinned-mobile-tablet 替代 editorial-pr49 对应六个场景；其他旧参考全部保留。后台新增参考限对应六场景，不改变路线级基线。

逐组 approval.json 记录真实 CI 原产物及 SHA、对应永久签名源提交与已核验相同树的实际 CI merge checkout（新登记组）、实际运行 context、逐图证据及独立审议依据。历史前图仍从原固定历史来源生成并逐图校验解码像素；静态后图为真实独立审核的原 CI 文件。真实候选须是有效批准源的严格后代且 build marker 对应实际受测 HEAD。镜像版本变化、未审场景、故意注入的缺陷及无授权源祖先均不得启用参考，仍按原历史比较。旧 0.1 pixelmatch 与 2% 差异预算保持不变；差异超限、引用完整性或布局缺陷仍使测试失败。

独立审核记录的 .json.raw 是原始审议字节，保存 SHA 对应的原件而非重新格式化副本。测试目录不作为生产构建输入。

PR #81 的本轮 L2 参考获项目负责人 2026-12-29 明确批准，限实际稳定场景的两个后台页面。上述60个新增登记来自原始官方运行 52535601920（Chromium job 162548426922、artifact 18151567622；Firefox job 162548426818、artifact 18152356634；WebKit job 162548426871、artifact 18153351046），官方原 ZIP 大小、SHA-256 与 API 原始元数据逐一校验，CI merge checkout tree 与永久签名源 8b233a7 的 Git tree 一致。WebKit 20个候选经实际图像核查，编纂均已进入编辑器，captureFailures 为空；Firefox 390×900 深色编纂原运行因捕获未进入编辑状态，未登记原错误图；后续独立稳定再采见下。Chromium 1440×900 深色历史差异约 1.968%，对明确已批准前代图约 2.292%；该单场景精确替代旧组 editorial-pr66-chromium-dark-desktop 对应参考，不修改阈值。

schemaVersion 3 每个场景独立绑定既有明确前代（若有），严格校验旧登记名称、源提交、字节/像素哈希、路由/角色/引擎/浏览器/运行环境/视口/主题和历史基准。按原 CI 报告重新计算历史差异与有效前代差异，并核对前图、后图、差异图和实际 CI 前代图哈希；新参考必须对有效参考差异大于原 2%，源提交必须是前代严格后代。所有历史记录原字节保留。校准工具仅生成外部草稿；没有明确批准的场景不可登记。

Firefox 深色 390×900 编纂的单场景再采经总管独立核对，正式官方运行 52541037273（job 162558606246、artifact 18152797224），API 摘要及原 ZIP 字节验证通过，实际渲染及永久签名源均为 d7b1f8f52d37bf78a8b3e1cde44e46e025075006（tree 837644bd350e11cccb5bdaa1def293f0af29893b）。编辑器标题、保存及取消入口完整，captureFailures 为空。历史差异 3.974358974358974%，有效旧参考差异 5.076923076923077%；精确替代 editorial-pr49-firefox 对应单场景。该诊断中的 admin 390 深色不重复登记，未采信任何缺失编辑器截图。

L2 full 锁定容器新增12个稳定场景：原始官方运行 52535601920（job 162548426585、artifact 18152852393），实际渲染 merge checkout 323b11073385e80054eb033de06ad8d4d516aaba，与永久签名源 8b233a7bfd11875edb1b813f606ddffaa0e2fbd8 同一 Git tree 9c572bfb15d48a401809c8aa0fd5ff0b4b216a8e。360/430/1024 浅深主题各一：后台6张均为完整工作台，移动端紧凑两行指标及待办优先、1024桌面图表和工作分区正常；编纂6张均显示实际「新增委员会史」编辑器及标题、保存和取消入口。总管与独立复核逐图通过，captureFailures 为空，官方 ZIP/API 摘要及报告数据重算均通过。编纂仅精确替代 editorial-pr49-full 对应6场景；另外6场景以原历史比较依据新增后台参考，不涉及其他环境和场景。累计本轮 L2 73 个实际稳定场景登记，原2%阈值和既往历史记录保留。

最新官方运行 52543582113（Chromium job 162576459085、artifact 18155886252）仅剩 Chromium 1440×900 浅色编纂单场景超差。该场景经总管与独立复核原始图像确认，实际新增委员会史编辑器、标题输入、取消和保存入口完整；差异限此前已批准的委员会史搜索、空态及编辑器布局，导航稳定，captureFailures 为空。实际渲染 merge checkout 4346ade09797777277ea56eba6a147f8983a81e0 与永久签名源 635f0732b74a470c41f2570b41d229f185a35a34 同一 Git tree d92af1c830ddd1e413a71fcc9870ae78fc84b4d7，官方原 ZIP/API 摘要及原始报告、图像逐项重算一致。历史差异 1.9337962962962962%，精确前代参考差异 2.1349537037037036%，仅该单场景替代 editorial-e9-chromium-light-desktop，对所有其他已通过场景不做重复校准。累计本轮 L2 74 个稳定场景，原2%阈值不变。
