# 统一身份认证 V1：选型及供应链验证记录（恢复工作稿）

基线 700d96de9a5cd0c3ae33692b6637a79373965f5d。原云端工作树发生回退，本记录依据已取得的原始工具证据恢复，以下通过结果仅是原候选历史证据；恢复后的新候选须重新核验。架构与迁移回退见 [V1 契约](auth-unified-v1-contract.md)。

| 组件                    | 版本   | 许可 | 使用范围                                |
| ----------------------- | ------ | ---- | --------------------------------------- |
| @simplewebauthn/server  | 14.2.1 | MIT  | Pages Functions、独立 Worker            |
| @simplewebauthn/browser | 14.2.0 | MIT  | 前端原生认证交互，14.2.1 浏览器包不存在 |
| otplib                  | 13.6.0 | MIT  | 服务端 TOTP                             |
| openid-client           | 6.9.1  | MIT  | 服务端 OAuth/OIDC                       |
| ws                      | 8.23.4 | MIT  | 既有测试工具传递依赖最小安全更新        |

官方资料：[SimpleWebAuthn](https://github.com/MasterKale/SimpleWebAuthn)、[release v14.2.1](https://github.com/MasterKale/SimpleWebAuthn/releases/tag/v14.2.1)、[安全公告](https://github.com/MasterKale/SimpleWebAuthn/security/advisories)、[otplib](https://github.com/yeojz/otplib)、[openid-client](https://github.com/panva/openid-client)。

原候选根与 Worker 分别新增 36 个锁文件包实例、前端新增 1 个；新增声明许可证仅 MIT、Apache-2.0、BSD-3-Clause、0BSD。原候选正式 `npm run check:license` 通过 798 个包实例，Node24.24.0、npm11.21.3 三组 `npm ci --ignore-scripts` 真实成功：根 544、Worker 119、frontend 164。恢复后重新执行。

初始候选官方 npm audit 根18 moderate/1 high；Worker0 moderate/3 high；frontend1 moderate/0 high。高危均源于既有 ws：根8.23.2，Worker8.23.1。公告：[GHSA-8862-65x6-997w](https://github.com/advisories/GHSA-8862-65x6-997w)、[GHSA-25qv-j4h4-x525](https://github.com/advisories/GHSA-25qv-j4h4-x525)、[GHSA-rx28-c24h-x234](https://github.com/advisories/GHSA-rx28-c24h-x234)、[GHSA-w7p6-25gg-jppr](https://github.com/advisories/GHSA-w7p6-25gg-jppr)。最小修复锁 ws8.23.4，保留原 Wrangler/Miniflare/Puppeteer 版本。原候选修复后同时间并行核验原700d96de根锁24 moderate+1 high，候选24 moderate+0 high（新增项目[]、移除仅ws、严重度变化[]）；Worker0全部、frontend既有fflate 1 moderate。根 moderate 集中开发工具 glob/minimatch/tar/ESLint/包管理；不得宣称零漏洞。恢复后新结果重新记录。

原隔离真实 Node24 和 Workerd/Miniflare 5.20261208.1，兼容日2025-05-23 + nodejs_compat，依据实际 esbuild 0.28.2 bundle 探针通过 HTTP200：WebAuthn challenge、TOTP 生成验证、OIDC state/nonce/PKCE、合成 D1 batch 六项 true。不是完整认证流程或真实生产验证，须在新候选重测。

原隔离密码派生真实 Workerd 测试：旧100k验证、新600k验证、版本前缀与错误密码拒绝均准确，四次派生冷启动墙钟约4.19秒，不代表CPU时间。Cloudflare [Workers Limits](https://developers.cloudflare.com/workers/platform/limits/) 官方 Free HTTP CPU 10ms，Paid默认30秒；[Wrangler Limits](https://developers.cloudflare.com/workers/wrangler/configuration/) 官方明确本地开发不执行生产网络限制；WebCrypto [官方说明](https://developers.cloudflare.com/workers/runtime-apis/web-crypto/)。现有账号只读确认独立Worker usage_model standard、实际兼容日2025-05-23/nodejs_compat，无返回自定义 limits，standard不能证明订阅级别；订阅API权限不足。按最严格10ms规划，无法证明实际CPU预算则上线阻断，不擅自付费或削弱KDF。实测登录负载需受控配置及审批，且无真实账户数据。

正式邮件、第三方provider及物理通行密钥验证、跨设备、生产迁移/回退与最终CI、独立安全评审均待验。未部署、未变更生产权限或配置。

## 恢复后实际复测及CPU预算

依赖三套实际 npm ci 再次成功，root544、Worker119、frontend164，ws 两处实际8.23.4。恢复后官方 audit 三套均 exit0：root18 moderate、Worker0、frontend1 moderate，0 high/0 critical；全树正式许可证门禁再次通过798个包实例。原同一时刻的基线差异仍是已取得的历史证据；本轮未把审计源随时间的变化误作依赖引入。

隔离真实 Workerd 20 次合成请求，bash time 的本机进程树 CPU 汇总记录：

| 操作        |  成功 | 运行请求墙钟 | 进程树 user+sys | 扣独立 warm 基线粗估每次CPU |
| ----------- | ----: | -----------: | --------------: | --------------------------: |
| 空请求 warm | 20/20 |         93ms |          1.374s |                           — |
| 旧100k      | 20/20 |        396ms |          1.597s |                     11.15ms |
| 600k        | 20/20 |       2101ms |          3.459s |                    104.25ms |

另独立有界 5次旧100k 串行128ms、5次600k串行524ms、6次600k双并发588ms，均成功。最初 /proc 采样无法归属 Workerd CPU 所得0无效。上述进程树CPU差分含独立进程启动和环境波动，只能作为本地近似，不是Cloudflare生产计量。实际账户只读核实 usage_model standard，未知具体计划；Free HTTP CPU 10ms是保守标准。由于600k CPU粗估显著超过限制且真实生产CPU未知，**不批准启用新KDF、强制高权或邮件重置**；不得为了运行预算降低密码强度、强制购买付费或引流真实凭据。候选需显式 AUTH_PASSWORD_KDF_APPROVED，默认拒绝新散列或高保证重置而不破坏既有站点兼容；真正启用仍须隔离性能、授权和发布批准。Passkeys 可作为更强认证的优先试点，但必须完成独立策略、恢复、可用性验证。

## 2027-01-01：私有原生 KDF 替代路径（未批准生产）

保留上述历史本地测试证据。实际 Cloudflare 隔离 DO 合成 WebCrypto 测试拒绝 600k PBKDF2（该 API 上限 100k）；随后固定合成输入的原生 scrypt OWASP 推荐 64 MiB 档在实际隔离 DO RPC 成功，CPU 266ms，临时资源均已清理。采用 Cloudflare 支持的原生 Node Crypto 接口而非自行实现密码学；独立候选仅包含不公开的服务和内部绑定接入，默认无正式资源、无新写入批准。单次真实计算不能证明目标环境容量、峰值内存、实际收费计划或标准认证。已发行新格式的验证必须独立于新写入批准持续可用，绝不自动降级或以旧快照覆盖新增安全信息。正式资源、绑定、容量、回退、合法语料与最终生产授权仍需确认。
