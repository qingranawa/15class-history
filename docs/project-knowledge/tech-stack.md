---
last_updated: 2026-12-26
covers_commit: 4b93753
---

# Tech Stack

版本取自当前仓库的 package.json；本机安装与生产部署版本应分别核验。

| 层 | 技术与版本 |
| --- | --- |
| React 前端 | React / React DOM 19.3.1，TypeScript 7.0.2（strict），Vite 8.4.2 |
| 路由与数据 | React Router 7.18.8，TanStack React Query 5.108.7，Zod 4.6.7 |
| 样式与组件 | Tailwind CSS 4.3.5，Radix Select/Slot/Toggle/ToggleGroup，Lucide React；CSS Variables 与共享 UI |
| PDF | @embedpdf/viewer-react 3.8.0 |
| 后端 | JavaScript ES modules；Pages Functions 与 Cloudflare Worker，Wrangler ^4.0.0 |
| 数据库 | Cloudflare D1（SQLite） |
| 质量工具 | ESLint 10、Stylelint 18、Prettier 3、Playwright 1.66.0 |
| Node.js | package engines >=24.15.0；CI 固定 24.24.0 |

根项目、frontend 与 worker 独立管理 npm 和 lockfile。前端使用 Vite 构建；图谱和分享绘制由 React 组件管理。旧 HTML/CSS/JS 入口及 CDN 图表脚本已移除。正式 Pages 输出 `frontend/dist`，旧历史 URL 兼容仅是路由转换。

[构建与发布约定](../operations/react-pages-build.md)分别规定本地、CI 和生产验收标准；线上版本以实际部署验证为准。
