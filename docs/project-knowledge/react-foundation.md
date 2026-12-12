---
last_updated: 2026-12-12
status: stage-2-foundation-in-progress
covers_branch: feat/react-foundation
---

# React 基础架构建设记录

本文记录第二阶段在独立分支中的实际实现。权威迁移范围、业务清单、安全要求和七阶段路线见 [React 迁移规划](react-migration-plan.md)。截至本记录，第一阶段已合并；第二阶段基础工程已建立并完成本地专项检查，但阶段退出门槛尚未全部关闭。第三阶段和业务迁移均未开始。

## 已落地的工程结构

- `frontend/` 是独立 npm 项目，不加入 npm workspace；仅由 `frontend/package.json` 与 `frontend/package-lock.json` 管理 React 依赖。根目录项目仍管理旧前端构建和检查。
- React shell 包含 React 入口、手动定义的 TanStack Router、TanStack Query Provider、Tailwind 样式与主题令牌、shadcn/ui 风格 Button 基础组件和 `cn` 工具。入口 route 为空，不显示占位业务内容或合成业务数据。
- `src/features/README.md` 记录业务领域的建议归属。尚未迁移页面，因此不会为未来的 API、schema、hooks 或权限逻辑建立空壳抽象。
- Vite 输出只写入 `frontend/dist`；旧版构建继续使用根目录 `dist/development` 和 `dist/release`。React source map 关闭，目标语法为 ES2022。
- 开发服务、生产构建和本地预览分别由 Vite dev、Vite build 和 Vite preview 提供。React 预览与 Cloudflare Pages 生产发布没有连接。

## 锁定依赖和运行时

所有直接依赖版本均精确固定在 `frontend/package.json`，lockfile 锁定完整解析树。关键版本如下：

| 项目 | 锁定版本 |
| --- | --- |
| React / React DOM | 19.3.1 |
| TypeScript | 7.0.2，开启 `strict` |
| Vite / React plugin | 8.4.2 / 6.3.1 |
| TanStack Router | 1.171.0 |
| TanStack Query | 5.108.7 |
| Tailwind CSS / Vite plugin | 4.3.5 / 4.3.5 |
| shadcn/ui 基础 | 源码组件模式；Radix Slot 1.5.3、CVA 0.7.1、clsx 2.1.1、tailwind-merge 3.7.3 |
| Motion | 15.0.2 |
| Zod | 4.6.7 |
| Lucide React | 1.90.0 |
| Playwright | 1.66.0 |

Prestige UI、Magic UI、React Hook Form 没有安装；当前没有实际需求调用它们。根 CI、旧版浏览器工作流和 React workflow 使用同一个 Node.js 24.15.0 运行时基线；前后端两个 npm 项目分别执行 `npm ci`，没有 workspace hoisting。

## 常用开发与检查命令

从仓库根目录执行：

```sh
cd frontend
npm ci
npm run dev
npm run typecheck
npm run build
npm run preview
npm run test:unit
npm run test:e2e
npm run check
```

Playwright 默认对构建后的 preview 运行；设置 `REACT_TEST_DEV_SERVER=1` 时改用 Vite dev server。React CI 仅在 `frontend/` 安装与检查，不取代根目录旧版检查。PR 若涉及两边，分别安装对应 lockfile。

## 构建产物检查和发布边界

构建先清理并确认输出路径位于 `frontend/`，再执行 TypeScript 检查和 Vite build。递归 scanner 检查输出目录内所有文件（含入口、动态 chunk、CSS、HTML 和静态资源），拒绝非普通文件及符号链接、禁止的数据/归档文件类型和文件名、公开 source map，以及已知私有 canary、JWT/凭据、名册和受限等级字段特征。随后为发布文件生成 SHA-256 `BUILD-MANIFEST.txt` 和扫描状态记录 `RELEASE-ARTIFACT-APPROVAL.txt`；该记录固定为 `production-approval=not-granted`。CI 再次校验扫描和 hash，并执行文件体积预算。

此 scanner 是已知模式扫描，不可能证明任意未知私有文本都不存在。它不能替代生产史事只由 API 获取、构建不携带生产数据、后端执行权限判断及现有 Pages 发布审批。Vite 产物检查没有改动或取代旧版 `scripts/public-artifact.mjs`。本仓库未配置 React Pages deploy job，也未触发部署。

## 浏览器和性能基线

Tailwind CSS 4 对应的当前目标下限为 Chrome/Edge 111、Firefox 128、Safari/iOS Safari 16.4；这是待维护人确认的支持承诺。Playwright Chromium/WebKit 自动化通过不等同于在这些最低发行版浏览器上实测，特别是 WebKit 不等同 Apple Safari。本地环境没有最低发行版真实浏览器和真实中端移动设备，相关验收仍待完成。

五轮 legacy release 与 React 空壳 Chromium 冷/暖缓存报告和方法见 [性能基线及预算](../qa/react-foundation-performance-baseline.md) 及机器可读报告 [react-foundation-performance-baseline.json](../qa/react-foundation-performance-baseline.json)。`frontend/performance-budget.json` 冻结了当前空壳 HTML/JS/CSS 和总输出体积上限，并由 React 构建检查执行。现有业务路由、动态分包和可见页面尚不存在；不能把零 async chunk 或空壳无 FCP/LCP 当作未来业务页面达标，业务性能门槛需在实际路由迁移时重新匹配并审查。

## 核验事项和待办

Cloudflare 只读核验发现 Worker 及 Pages preview/production 的 JWT 和 CORS 变量类型为 `plain_text`，CORS 当前是通配符。Pages 项目配置的生产分支为 `main`、output directory 为 `history`、build command 为空；最新成功部署对应 `main@a43eafc`。实际上传内容是否经仓库的 archive 清理、扫描和审批无法由元数据证明。另发现素材本人更新路由可提交 `status` 字段，业务维护人须确认其权限语义。

上述情况仅记录为待负责人确认或单独授权的安全/发布事项。本阶段没有修改 JWT/CORS、素材 API、Workers、D1、MCP 或 Pages 配置，也没有把密钥写入文档或前端。

本阶段专门检查已执行的范围和结果以实际 PR 检查与本地构建结果为准。真实最低版本浏览器核验、真实移动设备基线、生产 Pages 产物来源和发布审批证据、JWT/CORS 处置、素材状态责任确认仍是遗留项。第二阶段不得据此宣告已完全验收；完成独立 PR 审查后仍须先关闭其阶段门槛，再由后续授权启动第三阶段。
