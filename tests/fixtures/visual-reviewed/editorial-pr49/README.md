# 委员会史编辑器视觉参考

本目录仅用于 CI 测试，包含六组经过独立审阅的合成页面截图。来源为 GitHub Actions run 51963847237、artifact 17918830789，原始证据及哈希见 `approval.json`（GitHub 官方 artifact digest 与单独归档的独审证据 ZIP SHA 分列，不将后者视作原始下载包）。两级独立复核确认改动限于用户授权的委员会史编辑器布局。

画面只适用于锁定 Node trixie 容器（镜像摘要见 manifest，Linux x64 Debian 13）、Chromium 160.0.8195.19、Chairperson 合成会话、`/editorial?embedded=1`、320/390/768 × 900、浅深两主题。历史前图的原始 PNG 哈希及解码 RGBA 哈希均登记；运行时核对 RGBA，以排除编码元数据差异，不容差。后图为原 CI 输出文件，校验文件和解码像素。Ubuntu 托管运行器即使 Chromium 版本相同，也不得借用本目录参考。

仅当获审源提交严格为实际候选 Git HEAD 的祖先、源码树匹配且候选构建标记对应 HEAD 时启用参考。历史图仍生成、比较和登记。未审用例、非对应浏览器及故意注入缺陷仍使用原历史参考。已审场景相对于静态后图仍执行相同 0.1 pixelmatch 参数及 2% 阈值；不允许用当前 PR 的任意引用重建参考。
