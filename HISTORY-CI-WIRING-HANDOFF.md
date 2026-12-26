# 班史首个自托管制品证据候选：实施与运行说明

> 历史诊断接线记录：状态、候选分支、Runner 和操作步骤记录于原交接时点，供追溯。当前 main 的配置见 `.github/workflows/history-candidate-provenance.yml`；实际 Runner/远端状态需重新核验。

**状态：独立 worktree 中已形成可审查接线。未注册 / 启用 Runner、未提交远端、未触发 CI、未发生预览或生产部署。正式 PR Acceptance、发行门槛及阶段审批均保持原状。**

本补丁只新增诊断型工作流、最小入口适配、现有 B 离线护栏及定向测试。适配 A 修订版 `frontend/scripts/business-ci-provenance.mjs`（此补丁不修改 A 文件）。不是 Runner 迁移本身，也不改变五级 PR、任何旧 CI/required contexts 或冻结性能预算；构建 Linux 容器、浏览器、真机和全部 PR 门禁不能用此诊断代替。

## 获批后才执行的一次快进：编译证据接入

1. 在**真实签名的目标树**上检出最新 #25 或明确另行批准的 exact SHA，审核 A 与 B 补丁，再把两者加到单独的 `phase4/public-startup`。本地测试用的快照 worktree 不是真实远端历史，不得直接拿它推。保持既有标签、已审代码和原 CI/部署配置。维护人使用批准的 GPG key 签署一次快进，签名后再固定最终完整 SHA、A/B 差异、目标分支、指纹和可信隔离记录。尚未获得推送授权。
2. 推前只读确认 GitHub 规则**确实**限制该 ref 的创建、更新与删除，以及审批后的强推/删除禁止；清点将因该准确 push 触发的 Actions、GitHub Apps 和 Pages 集成。不得让任意同仓分支作业使用受信 Runner，仅 `github.ref_protected` 或仓库注册不充分。独立记录每项外部条件；没有可执行的仅信任作业准入策略就不连接 Runner。
3. 原站原生 Git 预览仍为 all，预览与生产共用 D1；空有“工作流没有部署代码”并不能保证 push 无副作用。按 [Cloudflare Git 集成文档](https://developers.cloudflare.com/pages/configuration/git-integration/github-integration/#skipping-a-build-via-a-commit-message)，签名提交的**首部**使用 `[CF-Pages-Skip]`，并在实际环境核实该集成会跳过本 ref；若不能证明，须另获批准关闭/排除这条旧预览入口并回读确认。不能用 GitHub 的 `[skip ci]`，不能将旧预览当隔离环境或写入共享 D1，未经另批也不要打开新 PR 触发其他 hosted 检查。
4. 准入要求：经独立实机检查的班史专属、仓库级且非试点 Runner；专用非个人低权限账户、专用工作目录、没有生产与其他仓库凭据，真实 Mac Intel / 8 GB 串行，在其固定工具路径 `/opt/qingran-history-ci/bin` 验证 root 管理的 Node 24.24.0、npm、Git、GnuPG、Python3。只注册单个 `qingran-history-formal-...` repo 专用标签（`--no-default-labels`），不允许默认 `self-hosted` / `macOS` / `X64` 路由，也不借插件 Runner。独立证据应包括仓 ID、runner ID/名称/组/注册真实 OS 拼写与具体标签、物理隔离及队列审查；哈希字段本身不证明这些事实。新管理员操作另获批准，本次不索取或重用密码。
5. 维护人（不是 PR、制品或 dispatch 输入）把批准的精确 SHA、公钥和指纹、专属标签、runner 证据 JSON 放在仓库配置变量 `HISTORY_CI_APPROVED_SHA`、`HISTORY_CI_SIGNER_PUBLIC_KEY`、`HISTORY_CI_SIGNER_FINGERPRINT`、`HISTORY_CI_RUNNER_LABEL`、`HISTORY_CI_RUNNER_RECORD_JSON`；保留独立只读副本。全部审查通过且 runner 准入已落实后，才临时设置 `HISTORY_CI_ARMED=true`，由清然将**带 [CF-Pages-Skip] 且已签名的同一个 SHA**普通快进推到专用 ref。无 `workflow_dispatch` 兜底，防止从任意 ref 手工发起；现有 main 不需要增加注册入口。缺任一设置或不匹配时 Mac job 不会入队。连接 Runner 前先匹配实际 API job（sha/ref/attempt=1/label/repository）与唯一队列；遇到陌生或并发领用即时拒绝，保持未连接，不能由 workflow 脚本替代这个门槛。执行后立刻解除 armed 并收尾、停监听，不自动重跑。保护分支与现有 Pages 原配置均未核实已符合此启用要求。

本作业仅 contents:read。Checkout 固定 exact SHA、无缓存、不保留 GitHub 凭据；只导入批准的公钥至 job 私有 GnuPG；核验签名后才执行 checkout 里的适配/A 构建。临时 npm home/cache 与证据输出都在 job 专用 temp，取消/异常也需宿主检查清理。只上传 `bundle/` 中的 `proof.json` 与 `dist/`，`.vite` 显式纳入；不上传依赖、原始日志或签名配置。不会将绿色诊断替代三项冻结红线、正式 PR Acceptance 或独立阶段验收。

## CI 完成后，独立云端复核，不在 Mac 部署

在有只读 GitHub 访问的审查端，保留独立审批锚、从实际 Actions API 查 exact run/attempt/job/artifact IDs，下载原 ZIP 到私有位置。按 A 规则只将确认的 `dist/` 内容安全暂存在独立且不可并发改写的目录，`proof.json` 留在 ZIP 证据，不进入发布目录；不盲目解包。B 输入由审批端持有、按模板脱敏填写，不能由候选工作流出示的布尔值自行通过。

```sh
python3 scripts/ci/verify-history-ci-handoff.py preview \
  --archive /private/evidence/actual-github-download.zip \
  --a-expectations /private/review/approved-expectations-exact-run.json \
  --policy /private/review/approved-B-policy.json \
  --evidence /private/review/fresh-B-evidence.json \
  --artifact-dir /private/staging/payload-only
```

连接器/审查端按 A 要求提供 GitHub 只读访问；不得把 Runner 管理权限放给工作流。桥接依次实际执行 A 对 GitHub ZIP 的核验、A 对本地暂存 `dist/` 完整摘要的核验，再执行 B 对同一目录、独立策略的复核。A 冻结红即停止，绝不把 A 的诊断收据写成 B 的正式 CI/阶段/审批。相同功能适用于 `merge`、`release` 前置检查；既有生产 rollback 用 B 的独立 `rollback` 证据，不能套用这次候选的 ZIP。任何模式只给只读预检结果，不执行发布，也不接受任一阶段。五期仍需四期完成后单独批准。

### 诊断环境固定供应与整站预览范围

诊断 Node 与 #25 候选 `measurement.node` 同为 v24.24.0。正式启用前由已授权的管理端取得 [Node.js 官方 Intel Mac 发行包及签名校验值](https://nodejs.org/en/blog/release/v24.24.0#shasums)，使用独立受信 Release keyring 验签，再核对 `node-v24.24.0-darwin-x64.tar.gz` SHA-256 `584e8ea7a28ae61bd74d550c23883026b6febf7c0def35588a0ff62128875272`。核实 `/opt/qingran-history-ci/bin/node` 和同包 npm 实际解析到管理员拥有、作业账户不可写的已验安装，保留完整 npm 目录及核验回执。不在工作流中下载、升级或使用浮动版本，不改常规 CI。官方 Intel 包最低 macOS 13.5；系统/工具/权限未核实就保持未 armed。

A ZIP 的 `dist/` 是 React 静态树，不能单独验证整站预览。React transport 要求同源 `/api`；`functions/api/[[path]].js` 在 dist 外。真预览须另获批准并核实同一签名源码的 Functions 工件与路由，保持静态字节与 A 收据一致，只绑定隔离合成 D1；不使用现有共库预览或生产代理。独立诊断 SHA 的结果也不能替代 #25 exact HEAD required checks。此次不触发安装、部署或 Runner 作业。

## 本次实际验证

- 已从官方 action.yml 读取两个固定 actions commit，确认 checkout 的 `persist-credentials` 与 upload 的 `include-hidden-files` 输入存在。
- `PYTHONDONTWRITEBYTECODE=1 python3 tests/ci/test_history_ci_wiring.py`：4 组定向测试，覆盖真实 adapter CLI 正负、未知/混用平台、重新运行、保护 ref、错签 SHA、插件/默认标签、A/B SID/工件错配、冻结红、缺正式 CI、修改暂存字节。A 网络核验成功不模拟成实际 API；桥接全通仅使用合成收据。
- 本地 YAML 结构检查、全部 shell 语法及 `git diff --check`；没有真实 GitHub Run ID。隔离持久 Mac 尚未取得。
