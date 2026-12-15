---
last_updated: 2026-12-13
status: measured-provisional
---

# React Foundation 性能基线与预算

此报告记录同一 Linux Cloud VM 上的 legacy sanitized release 和 React foundation 公共应用壳。当前 React 壳包含全局导航、URL 状态、旧入口兼容页及共享会话身份展示，尚无业务档案或业务表单。机器可读的逐样本统计、来源提交、浏览器条件和运行时信息在 [JSON 报告](react-foundation-performance-baseline.json)。本报告中的 legacy p75 作为后续相同页面或等价交互的回归参考；它不代表 React 业务模块已经测量。

## 测量方法

- 运行时：Node.js 24.19.0、Playwright 1.66.0、Chromium 154.0.8037.57、Linux x64、AMD EPYC 9V74 VM，3 个可用逻辑核。
- 页面：旧版 `npm run build:pages:release` 生成的 sanitized release 首页，以及当前 React foundation 首页壳。两者通过本机 HTTP 静态服务访问，不连接生产 API、账户或数据。
- API 请求：performance harness 覆盖 `fetch`，`/api/**` 返回空的合成 JSON 或合成 401；外部 fetch 被拒绝。测试使用归档清理后的旧版构建，不从生产服务取数据。
- 每种页面/视口重复 5 次；每轮在新浏览器 context 冷启动一次，再在同 context reload 测暖缓存。统计使用排序样本中 `ceil(0.75*n)` 对应值作为 p75，故五样本 p75 为第 4 个观测值。
- 桌面视口 1365×900。移动端使用 Chromium 390×844、deviceScaleFactor 1、CPU slowdown 4x、150ms RTT、200,000 B/s 下载和 93,750 B/s 上传；这是模拟，不是真实手机。
- 采集 navigation/DOMContentLoaded/load、FCP、LCP、CLS、长任务、Performance Resource Timing 子资源传输量、Event Timing INP，以及旧版搜索入口/移动筛选按钮和 React 栏目导航点击到下一帧反馈。React 移动端导航使用 Chromium 触摸仿真。另对实际加载文件分别计算 raw、gzip level 9 和 Node Brotli 默认压缩大小。
- 本地 HTTP 静态服务器没有 gzip/Brotli 内容编码。报告中的 `transferBytes` 汇总 Resource Timing 子资源，不含 document navigation；`assetRawBytes` 等资源清单统计则额外纳入 `index.html`。gzip/Brotli 是对文件离线重算，不能与浏览器传输值混为一谈。报告还记录来源和每轮资源数。
- `performance-budget.json` 的 artifact 最大值以本次输出为基线并留 5% 体积余量；压缩后的入口 HTML 因哈希文件名影响取值，留 10% 余量。React 壳 FCP/LCP、CLS、长任务和栏目点击到下一帧上限以五轮 p75 加 10% 余量。构建检查会校验产物、样本报告和 Markdown 一致，并拒绝超出冻结上限的数据。
- 本次仅重测 React foundation；React 两组样本时间为 2026-12-13 16:38:16 UTC，来源代码提交为 `607e2bfab9dcc2b2adc08429c47c5e17878c1619`。测量使用无登录凭据的公开壳；本地 API stub 只用于阻止意外外连，不连接生产 API/数据库。legacy 两组沿用 2026-12-12 06:31:55 UTC 的原五轮样本，没有重测或改写其测量值。机器报告逐组保留 `measuredAt`，不得把报告顶层刷新时间误当成所有样本的测量时间。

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

## React 公共应用壳测量和冻结预算

React 壳已有可见标题、导航、URL 状态及共享会话状态。五轮测量的冷加载 FCP/LCP p75 为桌面 **860 ms**、模拟移动端 **3,568 ms**；CLS 为桌面 **0**、模拟移动端 **0.04**。冷加载 Resource Timing 子资源传输 p75 为 439,150 B（入口 JS/CSS，不含 HTML document navigation），桌面和模拟移动端相同；暖缓存子资源传输为 0 B。JS 为 424,876 B，CSS 为 14,274 B。长任务 p75 为桌面 **265 ms**、模拟移动端 **542 ms**。React 栏目导航点击到下一帧 p75 为桌面 **22.5 ms**、模拟移动端 **71.5 ms**。本次壳运行时样本在未登录状态采集；服务端角色显示通过独立合成账户浏览器用例验证。这些数据尚未覆盖史事阅读、搜索、筛选或任何业务表单。

React 首次加载文件组成的冻结基线如下。机器可读数值、测量提交及构建版本记录在 `frontend/performance-budget.json` 的 `artifactBaseline` 中；预算脚本将 Markdown 与该基线逐项核对，并把当前 Vite 构建另行与冻结上限比较。这样缩小构建产物时仍能通过预算，不需要改写历史基线。

该产物基线于 2026-12-13 16:38:16 UTC 在提交 `607e2bfab9dcc2b2adc08429c47c5e17878c1619` 上，以 Node.js 24.19.0 和 Vite 8.4.2 重新测量；值与下表及机器可读数据一致：

| 资源                                                          |       Raw | gzip level 9 |    Brotli |
| ------------------------------------------------------------- | --------: | -----------: | --------: |
| HTML                                                          |     449 B |        302 B |     194 B |
| 初始 JavaScript                                               | 424,576 B |    131,489 B | 113,563 B |
| 初始 CSS                                                      |  13,974 B |      4,012 B |   3,525 B |
| 首屏其它静态资源                                              |       0 B |          0 B |       0 B |
| 所有初始文件合计                                              | 438,999 B |    135,803 B | 117,282 B |
| Vite 完整 release 输出（含依赖 manifest、扫描清单和审批记录） | 444,225 B |            — |         — |

旧入口兼容页最大异步 JS chunk 为 1,647 raw / 918 gzip / 706 Brotli bytes；含并行的 not-found chunk 时，检查器识别到的最大动态路径增量为 2,172 raw / 1,305 gzip / 1,001 Brotli bytes。以上体积值的冻结上限分别增加 5% 余量；当前动态 chunk 只包含路由兼容和 not-found 内容，业务路由出现后须另行测量并冻结。

预算检查使用 Vite `.vite/manifest.json`，从 HTML entry 向下遍历全部传递静态 `imports`，并纳入 manifest 标记的 CSS 和 assets；也解析本地 HTML script/link/media/srcset/inline style 资源以及 HTML、首屏 CSS 中的 CSS `url()` 资源。对于 `dynamicImports` 入口，递归计算每条嵌套动态路由路径上父级和子级新增的传递静态依赖闭包，并纳入其 CSS 引用的资源，分别冻结最大单个异步 JS chunk 和最大动态路径增量总资源。任何构建 JS 若无法归入首屏静态图或 manifest 动态依赖图会使检查失败，避免只看 HTML 入口 script 而漏算静态 vendor chunk 或路由分包。manifest 本身也由 release scanner 扫描并纳入文件清单。运行时壳 p75 上限按当前五轮样本增加 10% 余量；后续同页/等价功能不得超过。业务路由须在自身交付时重新测量并评审预算。

## 遗留验收项

- 移动设备数据仅来自 Chromium 节流模拟，不能代替真实中端 iOS/Android 设备的首屏和触摸交互实测。第二阶段退出须保存实机型号、OS/浏览器版本、网络条件、冷/暖样本及核心交互结果，并据此确认/修订性能预算。
- 最低浏览器目标需维护人批准：Chrome/Edge 111、Firefox 128、Safari/iOS Safari 16.4。之后须在这些实际最低版本专项验证并记录环境与结果。Playwright WebKit 不等同 Safari；模拟或当前稳定版通过均不能替代该阶段门槛。
- 当前 React shell 不加载业务数据，但已经包含可见导航和历史路由块；不得把导航性能数据推断为史事搜索、筛选或表单达标。实际页面迁移时按业务模块单独测量，并在对应阶段审查预算。
- 由于样本只有每场景五轮且运行在共享 VM，报告适合冻结阶段性资源体积和比较基线，不构成生产 SLA。测量应在同设备、相同构建/网络条件下重复，并同时报告环境与离散度。
