---
last_updated: 2026-12-12
status: measured-provisional
---

# React Foundation 性能基线与预算

此报告记录同一 Linux Cloud VM 上的 legacy sanitized release 和空 React foundation shell。机器可读的逐样本统计、浏览器条件和运行时信息在 [JSON 报告](react-foundation-performance-baseline.json)。本报告中的 legacy p75 作为后续相同页面或等价交互的回归参考；它不代表 React 业务页面已经测量。

## 测量方法

- 运行时：Node.js 24.19.0、Playwright 1.66.0、Chromium 154.0.8037.57、Linux x64、AMD EPYC 9V74 VM，3 个可用逻辑核。
- 页面：旧版 `npm run build:pages:release` 生成的 sanitized release 首页，以及当前 React foundation 空 route。两者通过本机 HTTP 静态服务访问，不连接生产 API、账户或数据。
- API 请求：performance harness 覆盖 `fetch`，`/api/**` 返回空的合成 JSON 或合成 401；外部 fetch 被拒绝。测试使用归档清理后的旧版构建，不从生产服务取数据。
- 每种页面/视口重复 5 次；每轮在新浏览器 context 冷启动一次，再在同 context reload 测暖缓存。统计使用排序样本中 `ceil(0.75*n)` 对应值作为 p75，故五样本 p75 为第 4 个观测值。
- 桌面视口 1365×900。移动端使用 Chromium 390×844、deviceScaleFactor 1、CPU slowdown 4x、150ms RTT、200,000 B/s 下载和 93,750 B/s 上传；这是模拟，不是真实手机。
- 采集 navigation/DOMContentLoaded/load、FCP、LCP、CLS、长任务、Performance Resource Timing 子资源传输量、Event Timing INP，以及旧版搜索入口/移动筛选按钮的点击到下一帧反馈。另对实际加载文件分别计算 raw、gzip level 9 和 Node Brotli 默认压缩大小。
- 本地 HTTP 静态服务器没有 gzip/Brotli 内容编码。报告中的 `transferBytes` 汇总 Resource Timing 子资源，不含 document navigation；`assetRawBytes` 等资源清单统计则额外纳入 `index.html`。gzip/Brotli 是对文件离线重算，不能与浏览器传输值混为一谈。报告还记录来源和每轮资源数。
- `performance-budget.json` 的运行时指标与 legacy p75 现在由构建检查直接对照机器可读报告；构建会在两份 JSON 不一致时失败。Markdown 表格按同一五轮报告更新。
- 本次因 Vite JS/CSS 构建 target 对齐 Tailwind CSS 4 候选浏览器下限，仅重测 React foundation；React 两组样本时间为 2026-12-12 14:21:46 UTC。legacy 两组沿用 2026-12-12 06:31:55 UTC 的原五轮样本，没有重测或改写其测量值。机器报告逐组保留 `measuredAt`，不得把报告顶层刷新时间误当成所有样本的测量时间。

## Legacy 基线（p75）

| 指标                                                       |    桌面冷 | 桌面暖 | 移动模拟冷 | 移动模拟暖 |
| ---------------------------------------------------------- | --------: | -----: | ---------: | ---------: |
| FCP                                                        |    720 ms | 156 ms |    4052 ms |     656 ms |
| LCP                                                        |    748 ms | 156 ms |    4112 ms |     656 ms |
| CLS                                                        |         0 |      0 |          0 |          0 |
| 长任务总时长                                               |     60 ms |   0 ms |     267 ms |     306 ms |
| INP（可观测 Event Timing）                                 |     16 ms |      — |      64 ms |          — |
| 搜索入口至下一帧                                           |   33.7 ms |      — |   119.9 ms |          — |
| 移动筛选按钮至下一帧                                       |         — |      — |    49.1 ms |          — |
| Resource Timing 冷加载子资源传输量（不含 HTML navigation） | 528,685 B |    0 B |  528,685 B |        0 B |

首轮冷加载命中的本地文件共 35 个，raw 252,655 B、gzip 71,247 B、Brotli 57,585 B。移动暖缓存长任务出现 306 ms，说明该短基线波动也应在真实设备复测时观察；p75 阈值不是每次运行的硬性通过定义。

## React 空壳测量和冻结的构建预算

React shell 没有用户可见内容和业务交互，因此 FCP、LCP、INP 及交互到下一帧均记为不适用；浏览器的 CLS 为 0。2026-12-12 14:21 UTC 按新构建目标重测后的冷加载 Resource Timing 子资源传输 p75 为 328,040 B（入口 JS 和 CSS，不含 HTML document navigation），桌面和模拟移动端相同；暖缓存子资源传输为 0 B。JS 为 319,709 B，CSS 为 8,331 B。加载文件清单另计入 HTML：HTML、入口 JS、CSS 共 327,906 raw bytes。空壳冷加载长任务 p75 为桌面 **78 ms**、模拟移动端 **163 ms**，与机器报告和 `performance-budget.json` 一致。空壳没有可见内容，所以这些长任务不能代表业务 UI 的首屏体验。

React 首次加载文件组成的冻结基线如下。机器可读数值、测量提交及构建版本记录在 `frontend/performance-budget.json` 的 `artifactBaseline` 中；预算脚本将 Markdown 与该基线逐项核对，并把当前 Vite 构建另行与冻结上限比较。这样缩小构建产物时仍能通过预算，不需要改写历史基线。

该产物基线于 2026-12-13 13:05:08 UTC 在提交 `1aee3e41ae8e3e44a0071350d421abda4a316ba9` 上，以 Node.js 24.19.0 和 Vite 8.4.2 重新测量；值与下表及机器可读数据一致：

| 资源                                                          |       Raw | gzip level 9 |   Brotli |
| ------------------------------------------------------------- | --------: | -----------: | -------: |
| HTML                                                          |     466 B |        323 B |    212 B |
| 初始 JavaScript                                               | 319,409 B |    100,810 B | 87,655 B |
| 初始 CSS                                                      |   8,031 B |      2,551 B |  2,220 B |
| 首屏其它静态资源                                              |       0 B |          0 B |      0 B |
| 所有初始文件合计                                              | 327,906 B |    103,684 B | 90,087 B |
| Vite 完整 release 输出（含依赖 manifest、扫描清单和审批记录） | 328,695 B |            — |        — |

预算检查使用 Vite `.vite/manifest.json`，从 HTML entry 向下遍历全部传递静态 `imports`，并纳入 manifest 标记的 CSS 和 assets；也解析本地 HTML script/link/media/srcset/inline style 资源以及 HTML、首屏 CSS 中的 CSS `url()` 资源。对于 `dynamicImports` 入口，递归计算每条嵌套动态路由路径上父级和子级新增的传递静态依赖闭包，并纳入其 CSS 引用的资源，分别冻结最大单个异步 JS chunk 和最大动态路径增量总资源。任何构建 JS 若无法归入首屏静态图或 manifest 动态依赖图会使检查失败，避免只看 HTML 入口 script 而漏算静态 vendor chunk 或路由分包。manifest 本身也由 release scanner 扫描并纳入文件清单。当前空壳没有异步路由，动态预算为 0 B；业务路由出现前须按匹配 legacy 页面重算并评审预算。运行时 p75 值是后续同页/等价功能的回归门槛，不代表空壳已验证业务页面。

## 遗留验收项

- 移动设备数据仅来自 Chromium 节流模拟，不能代替真实中端 iOS/Android 设备的首屏和触摸交互实测。第二阶段退出须保存实机型号、OS/浏览器版本、网络条件、冷/暖样本及核心交互结果，并据此确认/修订性能预算。
- 最低浏览器目标需维护人批准：Chrome/Edge 111、Firefox 128、Safari/iOS Safari 16.4。之后须在这些实际最低版本专项验证并记录环境与结果。Playwright WebKit 不等同 Safari；模拟或当前稳定版通过均不能替代该阶段门槛。
- 空 React shell 无业务数据、可见页面、搜索/筛选交互或路由 chunk；不得用本次 `n/a` 推断这些功能达标。实际页面迁移时按业务模块单独测量，并在对应阶段审查预算。
- 由于样本只有每场景五轮且运行在共享 VM，报告适合冻结阶段性资源体积和比较基线，不构成生产 SLA。测量应在同设备、相同构建/网络条件下重复，并同时报告环境与离散度。
