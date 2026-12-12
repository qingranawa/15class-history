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
- 采集 navigation/DOMContentLoaded/load、FCP、LCP、CLS、长任务、Performance Resource Timing 传输量、Event Timing INP，以及旧版搜索入口/移动筛选按钮的点击到下一帧反馈。另对实际加载文件分别计算 raw、gzip level 9 和 Node Brotli 默认压缩大小。
- 本地 HTTP 静态服务器没有 gzip/Brotli 内容编码。`transferBytes` 是 Resource Timing 实际传输值；gzip/Brotli 值是对构建文件离线重算，二者不能混为一谈。报告还记录来源和每轮资源数。

## Legacy 基线（p75）

| 指标 | 桌面冷 | 桌面暖 | 移动模拟冷 | 移动模拟暖 |
| --- | ---: | ---: | ---: | ---: |
| FCP | 720 ms | 156 ms | 4052 ms | 656 ms |
| LCP | 748 ms | 156 ms | 4112 ms | 656 ms |
| CLS | 0 | 0 | 0 | 0 |
| 长任务总时长 | 60 ms | 0 ms | 267 ms | 306 ms |
| INP（可观测 Event Timing） | 16 ms | — | 64 ms | — |
| 搜索入口至下一帧 | 33.7 ms | — | 119.9 ms | — |
| 移动筛选按钮至下一帧 | — | — | 49.1 ms | — |
| 实际冷加载传输量 | 528,685 B | 0 B | 528,685 B | 0 B |

首轮冷加载命中的本地文件共 35 个，raw 252,655 B、gzip 71,247 B、Brotli 57,585 B。移动暖缓存长任务出现 306 ms，说明该短基线波动也应在真实设备复测时观察；p75 阈值不是每次运行的硬性通过定义。

## React 空壳测量和冻结的构建预算

React shell 没有用户可见内容和业务交互，因此 FCP、LCP、INP 及交互到下一帧均记为不适用；浏览器的 CLS 为 0。冷加载本地传输 328,253 B（文件内容 328,119 B），桌面和模拟移动端各 2 个实际请求资源（HTML、入口 JS、CSS）；暖加载传输为 0 B。空壳冷加载长任务 p75 为桌面 60 ms、模拟移动端 116 ms。它不是业务 UI 的首屏指标。

React 首次加载文件组成如下，并由 `frontend/scripts/check-performance-budget.mjs` 从真实 Vite 输出重新计算、与 `frontend/performance-budget.json` 冻结的最大值比较：

| 资源 | Raw | gzip level 9 | Brotli |
| --- | ---: | ---: | ---: |
| HTML | 466 B | 324 B | 212 B |
| 初始 JavaScript | 319,409 B | 100,810 B | 87,655 B |
| 初始 CSS | 8,244 B | 2,582 B | 2,248 B |
| 所有初始文件合计 | 328,119 B | 103,716 B | 90,115 B |
| Vite 完整 release 输出（含扫描清单和审批记录） | 328,637 B | — | — |

当前最大异步 chunk 为 0 B，因为基础壳没有按需路由。以上硬预算只适用于当前基础壳；加入业务路由前必须依据对应 legacy 页面和已加载 route chunk 重建并评审预算。当前 CI 对这些构建字节上限作硬校验；运行时 p75 值作为后续同页/等价功能的回归门槛与报告依据，当前 foundation 不具备可校验对应页面。

## 遗留验收项

- 移动设备数据仅来自 Chromium 节流模拟，不能代替真实中端 iOS/Android 设备的首屏和触摸交互实测；该项影响第二阶段性能验收闭环。
- 当前环境未安装或访问最低发行版 Chrome/Edge 111、Firefox 128、Safari/iOS Safari 16.4。Playwright WebKit 不等同 Safari；最低版本浏览器专项仍待进行。
- 空 React shell 无业务数据、可见页面、搜索/筛选交互或路由 chunk；不得用本次 `n/a` 推断这些功能达标。实际页面迁移时按业务模块单独测量，并在对应阶段审查预算。
- 由于样本只有每场景五轮且运行在共享 VM，报告适合冻结阶段性资源体积和比较基线，不构成生产 SLA。测量应在同设备、相同构建/网络条件下重复，并同时报告环境与离散度。
