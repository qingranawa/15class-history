# CircleCI 迁移核对

当前保留 GitHub Actions 全部工作流和分支保护。原生项目「班史原生 CI」读取
`.circleci/config.yml`。旧项目「CI」的 GitHub Actions 兼容模式解析
`ci.yml` 的本地可复用工作流失败，不能作为迁移后的检查结果。

## 覆盖范围

| 原检查 | CircleCI 对应 | 当前处理 |
| --- | --- | --- |
| PR / push 核心质量、制品、性能预算 | `core`、`react_budget` | 已配置，须以同一提交的实际结果验收 |
| 密钥扫描、后端与数据回归 | `secret_scan`、`backend` | 已配置，须核对最新提交 |
| React 单测及 Chromium 端到端 | `react` | 已配置，须核对实际结果 |
| Chromium、Firefox、WebKit 编纂和视口矩阵 | `editorial` 矩阵 | 已配置 Trixie 镜像，须核对三项实际结果 |
| 本地发布构建、隔离迁移与备份恢复、MCP 契约、写入防护 | `release_checks` | 同时加入默认 CI，保留 `release_preflight` 手动入口 |
| 每周依赖安全审计、断链扫描 | `quality-inspection.yml` | 暂保留 GitHub Actions，尚未验证 CircleCI 定时触发 |
| 每月数据完整性、全浏览器、全量及视觉快照回归 | `quality-inspection.yml` | 暂保留，尚未迁移完整定时与视觉证据 |
| 按级别、模块、浏览器、视口和主题手动验证 | `quality-manual.yml` | 暂保留，原生手动参数覆盖尚未验证 |
| 发布后 Pages / Worker 只读烟测 | `quality-release-validation.yml` | 暂保留，尚未建立等价的只读手动入口 |
| 特定受保护分支的签名来源诊断 | `history-candidate-provenance.yml` | 暂保留专用自托管环境与授权条件 |
| React 基础检查 | `react-foundation.yml` | 部分由 `react`、`react_budget` 覆盖，暂保留原工作流 |

## 切换条件

先核对同一 SHA 的原生 CI、隔离发布预检以及 GitHub PR 检查回传。
在定时、手动、视觉和只读烟测的替代路径验证齐全前，保留原工作流和分支保护。
生产密钥、生产 D1 写入及 Cloudflare 部署不属于本迁移验证。

## 包体定位

在 Node 24.19.0 的 Windows 本地构建中，部署制品的受预算
`.js`、`.css`、`.html` 共 895,102 字节，距 754,688 字节上限
超出 140,414 字节。最大的资源为入口 JS 322,467 字节、
Radix Select 相关块 87,064 字节、Zod schemas 块 85,465 字节。
该结果仅用于定位。严格预算校验要求 Node 24.24.0，须在原生 CI 复核。

使用同一台机器、同一依赖目录和 Node 24.19.0，对历史提交进行隔离构建。
以下均为 Vite 输出的受预算资源原始字节数，未作为严格预算通过的证据。

| 提交 | 字节数 | 相对上一行 |
| --- | ---: | ---: |
| `f09793c`，预算依据的早期版本 | 705,199 | — |
| `4ba8877`，共享控件与档案状态 | 874,016 | +168,817 |
| `750ece4`，重点页面整改 | 882,391 | +8,375 |
| `855efab`，当前代码 | 895,102 | +12,711 |

主要增长发生在共享控件引入阶段。历史版本的输出没有独立的 Radix Select
块，当前版本新增约 87 KB；其余增长分布于入口、页面组件和样式。
Zod 的约 85 KB 在早期版本中已存在，不能将其算作本次新增。
当前尚未完成满足原预算的代码优化，需继续处理；不调整预算阈值。
