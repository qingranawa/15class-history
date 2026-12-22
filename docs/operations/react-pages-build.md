# React Pages 构建与发布约定

唯一发布产物为 `frontend/dist`。Cloudflare Pages 的构建命令仍为 `npm run build:pages:react`，该入口用前端 lockfile 安装依赖，并在生成 Vite 产物后执行现有敏感数据扫描及 React-only 产物检查。旧的 `history/` 不再是源码或发布入口。

本仓库的 CI 使用 Node 24.24.0。发布预检的 `npm run build:pages:release` 是为现有脚本保留的兼容名称：执行严格 React 构建，逐文件暂存同一已验证产物，`npm run check:bundle-budget` 再核对暂存哈希和原 React 冻结预算。它不会产生旧版页面，也不会部署。 `npm run check:react-bundle-budget` 继续独立显示真实产物的预算结果。

## 本地与 CI 验收

- `npm run test:components`、`npm run test:layout` 和 `npm run test:browser` 均运行 React 套件。全量浏览器验收选择 Chromium、Firefox 和 WebKit；手工运行可选择引擎、页面、视口及主题。
- `npm run test:editorial-cross-engine` 使用隔离的合成工作流覆盖编纂、后台访问和账号权限，不需要生产凭据。
- `npm run test:visual` 使用冻结的 main React 基线和同一份合成资料对比候选制品，保留浅深主题、视口覆盖及视觉缺陷注入负验证；禁止自动重写基线。
- 旧 `.html` 地址仅作为兼容入口，规范页面及深层刷新由统一 React 路由处理。API 和 Pages Functions 不进前端构建产物；路由兼容不会接管 `/api/`。
- `npm run check:feature-parity` 核对已迁移能力及 React 运行边界。前端构建、静态校验、部署预检只使用本地或合成数据。

组件和模块职责见 [React 前端架构](../project-knowledge/react-frontend-architecture.md)。

## 生产禁止事项

本次仓库改动不会恢复生产 Git 自动部署，也不会修改 Pages 设置、生产绑定或 D1。只读烟测只能核对既有版本。若需要发布或回滚，必须单独取得明确批准，并按[生产切换与回滚手册](react-production-cutover-runbook.md)核验同一份制品和同版本 Functions；任何本地或 CI 通过均不等于上线。
