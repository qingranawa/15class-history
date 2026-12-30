# React 完整制品子预算

按维护者授权，仅调整超限的包体指标。此记录不授予生产发布权限。Node 24.24.0、Vite 8.4.2、相同锁文件，依次取 main、#35、#36 的构建结果。

f141b009e20e40cb84f59ad83add2b6c1c6cbec2、17a64d6b76b190d6ab093aba5bc3ee58507dd10f、c23c0c9da0a716487174d7ca6081924b777244b2

运行 frontend 的 build:pages:deployment，按对应 SHA 运行 check-business-performance-candidate.mjs --candidate --expect-source。浏览器取 session-shell 匿名首页多次加载峰值。按三者最大值加 2.5% 向上取整到十、百或千字节。完整制品仍限 18,000,000，匿名静态入口 344,553，登录 gzip 138,064，Brotli 119,242。放宽后允许更大的首次传输和 PDF 按需下载，不减少实际流量。全局路径包含 PDF，另对非阅读器路径保留较紧限制，普通异步块 raw 仍限 88,064。单文件按 Vite 清单键匹配，其余文件沿用各分支默认值。

| 指标（字节）                                                                                           | main     | #35      | #36      | 原限 #35 | #35 新限 | 原限 #36 | #36 新限 |
| ------------------------------------------------------------------------------------------------------ | -------- | -------- | -------- | -------- | -------- | -------- | -------- |
| initialCssRawBytes                                                                                     | 19817    | 19954    | 19817    | 14673    | 20460    | 14673    | 20460    |
| initialCssGzipBytes                                                                                    | 5007     | 5044     | 5007     | 4213     | 5180     | 4213     | 5180     |
| initialCssBrotliBytes                                                                                  | 4419     | 4450     | 4419     | 3702     | 4570     | 3702     | 4570     |
| largestAsyncChunkRawBytes                                                                              | 1451797  | 1451797  | 1451797  | 88064    | 1489000  | 88064    | 1489000  |
| largestAsyncChunkGzipBytes                                                                             | 452775   | 452761   | 452780   | 25600    | 464100   | 25600    | 464100   |
| largestAsyncChunkBrotliBytes                                                                           | 370226   | 370089   | 369900   | 22528    | 379500   | 22528    | 379500   |
| largestDynamicRouteRawBytes                                                                            | 10446291 | 10446334 | 10446128 | 193536   | 10708000 | 193536   | 10708000 |
| largestDynamicRouteGzipBytes                                                                           | 3981512  | 3981641  | 3981435  | 67584    | 4082000  | 67584    | 4082000  |
| largestDynamicRouteBrotliBytes                                                                         | 3089900  | 3089886  | 3089499  | 59392    | 3168000  | 59392    | 3168000  |
| browserAnonymousJavaScriptRawBytes                                                                     | 462672   | 462702   | 462960   | 344553   | 474600   | 344553   | 474600   |
| 非 PDF largestDynamicRouteRawBytes                                                                     | 305201   | 313731   | 332780   | 193536   | 341100   | 193536   | 341100   |
| 非 PDF largestDynamicRouteGzipBytes                                                                    | 105585   | 110601   | 116407   | 67584    | 119400   | 67584    | 119400   |
| 非 PDF largestDynamicRouteBrotliBytes                                                                  | 93148    | 97481    | 102564   | 59392    | 105200   | 59392    | 105200   |
| 非 PDF largestAsyncChunkGzipBytes                                                                      | 28132    | 28111    | 28146    | 25600    | 28850    | 25600    | 28850    |
| 非 PDF largestAsyncChunkBrotliBytes                                                                    | 25312    | 25297    | 25335    | 22528    | 25970    | 22528    | 25970    |
| index.html                                                                                             | 323488   | 323023   | 323671   | 88064    | 331800   | 445805   | 445805   |
| node_modules/@embedpdf/core-signature/dist/index.js                                                    | 485606   | 485606   | 485606   | 88064    | 497800   | 445805   | 497800   |
| node_modules/@embedpdf/default-fallback-fonts/modules/noto-naskh-arabic-bold.js                        | 176478   | 176478   | 176478   | 88064    | 180900   | 445805   | 445805   |
| node_modules/@embedpdf/default-fallback-fonts/modules/noto-naskh-arabic.js                             | 178734   | 178734   | 178734   | 88064    | 183300   | 445805   | 445805   |
| node_modules/@embedpdf/default-signature-fonts/modules/allura.js                                       | 107914   | 107914   | 107914   | 88064    | 110700   | 445805   | 445805   |
| node_modules/@embedpdf/default-signature-fonts/modules/caveat.js                                       | 166154   | 166154   | 166154   | 88064    | 170400   | 445805   | 445805   |
| node_modules/@embedpdf/default-signature-fonts/modules/great-vibes.js                                  | 211654   | 211654   | 211654   | 88064    | 217000   | 445805   | 445805   |
| node_modules/@embedpdf/default-stamps/locales/de.js                                                    | 104878   | 104878   | 104878   | 88064    | 107500   | 445805   | 445805   |
| node_modules/@embedpdf/default-stamps/locales/en.js                                                    | 93826    | 93826    | 93826    | 88064    | 96180    | 445805   | 445805   |
| node_modules/@embedpdf/default-stamps/locales/es.js                                                    | 97458    | 97458    | 97458    | 88064    | 99900    | 445805   | 445805   |
| node_modules/@embedpdf/default-stamps/locales/nl.js                                                    | 98114    | 98114    | 98114    | 88064    | 100570   | 445805   | 445805   |
| node_modules/@embedpdf/default-stamps/locales/sv.js                                                    | 97034    | 97034    | 97034    | 88064    | 99460    | 445805   | 445805   |
| node_modules/@embedpdf/default-stamps/locales/zh-CN.js                                                 | 142354   | 142354   | 142354   | 88064    | 146000   | 445805   | 445805   |
| node_modules/@embedpdf/engine/dist/embedpdf-worker.source-5HRPZKqf.js                                  | 1003843  | 1003843  | 1003843  | 88064    | 1029000  | 445805   | 1029000  |
| node_modules/@embedpdf/engine/workers/embedpdf-worker.js                                               | 1001947  | 1001947  | 1001947  | 88064    | 1027000  | 445805   | 1027000  |
| node_modules/@embedpdf/engine/workers/inline-transport.js                                              | 992075   | 992075   | 992075   | 88064    | 1016900  | 445805   | 1016900  |
| node_modules/@jitl/quickjs-singlefile-browser-release-sync/dist/emscripten-module.browser-VTL2UBYQ.mjs | 703988   | 703988   | 703988   | 88064    | 721600   | 445805   | 721600   |
| src/features/principle/PrincipleViewer.tsx                                                             | 1451797  | 1451797  | 1451797  | 88064    | 1489000  | 445805   | 1489000  |

## 2026-12-29 维护者批准的制品余量修订

本次只调整已审核制品体积上限：多项正常同步后的非 PDF 路径曾仅超数百 raw 字节或数十 Brotli 字节；招募与权利保障联合候选的完整制品实测 17,989,748 字节，接近 18,000,000 字节上限。为后续正常业务扩展预留有限余量，无需因哈希或共享分块的小变化反复重构。

| 制品指标               | 原上限（B） | 新上限（B） |
| ---------------------- | ----------: | ----------: |
| 总制品                 |  18,000,000 |  20,000,000 |
| 非 PDF 动态路径 raw    |     341,100 |     380,000 |
| 非 PDF 动态路径 gzip   |     119,400 |     132,000 |
| 非 PDF 动态路径 Brotli |     105,200 |     116,000 |
| Vite 入口单制品        |     331,800 |     340,000 |

原始冻结性能基准及其受保护文件不修改；初始 HTML、匿名和认证真实首屏 JavaScript、真实浏览器首屏流量、非 PDF 单异步块、CSS、PDF、响应时间、完整性、功能、权限、安全及视觉检查全部保留。门禁仍对所有清单动态路径和全部制品按原计量器实际检查；发布配置只能在已审核上限以内进一步收紧，未知或超出的覆盖仍拒绝。修订仅为容量余量，不是放行未达到其他验收的产品。

## 2026-12-30 专属权利办理的有限余量修订

维护者批准本轮八类专属工单的真实业务与交互先行；合并前完整制品在权利管理路径实测 raw 388,352 B，原上限 380,000 B。仅将非 PDF 动态路径 raw 上限调至 390,000 B（+10,000 B），由既有计量器继续验证每条完整路径。gzip、Brotli、总制品、单分块、初始载入、其余性能、权限与安全门禁均不变；保留上一轮基准及批准记录，不将此余量修订视为其他验收通过。
