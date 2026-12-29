# 视觉参考登记：后台工作台与委员会史编辑器

当前静态参考仅限以下 56 个已经独立审阅批准的合成场景，分运行环境注册，不交叉复用。

| 参考组                               | 浏览器与渲染环境            | 视口宽度（均高 900，浅深各一） | 数量 |
| ------------------------------------ | --------------------------- | ------------------------------ | ---: |
| editorial-pr49                       | 锁定 trixie 容器 / Chromium | 320、390、768                  |    6 |
| editorial-pr49-full                  | 锁定 trixie 容器 / Chromium | 360、430、1024                 |    6 |
| editorial-pr49-matrix                | Ubuntu Hosted / Chromium    | 375、430                       |    4 |
| editorial-pr49-matrix-diagnostic     | Ubuntu Hosted / Chromium    | 320、390、768                  |    6 |
| editorial-pr49-firefox               | Ubuntu Hosted / Firefox     | 320、375、390、430、768        |   10 |
| editorial-pr49-webkit                | Ubuntu Hosted / WebKit      | 320、375、390、430、768        |   10 |
| editorial-pr66-chromium-dark-desktop | Ubuntu Hosted / Chromium    | 1440 仅深色                    |    1 |
| editorial-e9-chromium-light-desktop  | Ubuntu Hosted / Chromium    | 1440 仅浅色                    |    1 |
| admin-pr81-pinned-mobile-tablet      | 锁定 trixie 容器 / Chromium | 320、390、768                  |    6 |
| editorial-pr81-pinned-mobile-tablet  | 锁定 trixie 容器 / Chromium | 320、390、768                  |    6 |

PR #81 经项目负责人于 2026-12-29 21:53（UTC+8）明确批准上述12个合成场景。官方运行 52529081661 的原始图像与比较记录保留。仅在精确相同的渲染环境、新批准源严格后代且场景匹配时，editorial-pr81-pinned-mobile-tablet 替代 editorial-pr49 对应六个场景；其他旧参考全部保留。后台新增参考限对应六场景，不改变路线级基线。

逐组 approval.json 记录真实 CI 原产物及 SHA、对应永久签名源提交与已核验相同树的实际 CI merge checkout（新登记组）、实际运行 context、逐图证据及独立审议依据。历史前图仍从原固定历史来源生成并逐图校验解码像素；静态后图为真实独立审核的原 CI 文件。真实候选须是有效批准源的严格后代且 build marker 对应实际受测 HEAD。镜像版本变化、未审场景、故意注入的缺陷及无授权源祖先均不得启用参考，仍按原历史比较。旧 0.1 pixelmatch 与 2% 差异预算保持不变；差异超限、引用完整性或布局缺陷仍使测试失败。

独立审核记录的 .json.raw 是原始审议字节，保存 SHA 对应的原件而非重新格式化副本。测试目录不作为生产构建输入。
