# React 前端架构

本文记录当前仓库前端的实现边界。源代码位于 `frontend/`；页面由 React 组件和 React Router 7 驱动。本分支统一构建 React，旧 `history/` 页面源码已删除。历史回滚使用经批准的部署或版本。

## 启动与路由

- `frontend/index.html` 只提供 React 挂载点和 Vite 模块入口；
  `frontend/src/main.tsx` 用 `createRoot` 挂载 `AppProviders` 与
  `RouterProvider`。
- `frontend/src/app/router.ts` 创建单一客户端路由树。首页 `/` 根据 URL
  搜索参数显示 11 个史事与栏目视图：正史、学期、最新、外史、戏史、人物、
  列传、委员会史、年表、专题和统计。
- 规范路由包括 `/login`、`/account`、`/admin`、`/submit`、`/editorial`、`/principle`、`/guide`、`/contribute`、`/joinus` 与 `/records/:recordId`。根布局通过 `frontend/src/app/legacy-routing.ts` 仅转换明确登记的旧入口。旧首页 URL 会在
  React 路由内规范化到 `/` 并保留允许的查询状态；登录、账户、投稿、管理、
  编纂和说明页入口由 React 页面承接，未知或未授权入口进入站内回退页。
- 账户页的 canonical 路径是 `/account`。`frontend/public/_redirects` 以
  308 将 `/account.html` 与 `/history/account.html` 规范到 `/account` 并保留
  查询参数；React 路由另有固定目标的兼容跳转，供本地开发与非 Pages 静态服务使用。
- 页面之间通过 React Router 导航；筛选、阅读、弹窗、表单、待保存状态及
  动态列表都由 React props、state、context 和 Hooks 更新。

## 组件与业务域

`frontend/src/components/` 放置共享外壳和基础交互组件：导航、按钮、对话框、
Toast、会话提示以及加载、空状态和错误状态。组件支持 class 覆盖、变体和
组合；页面特有的布局与视觉仍由业务域决定。

`frontend/src/features/` 按业务域组织组件：

- `records/`：史事首页与筛选、搜索、阅读器、版本/关联/评注、人物档案、关系
  图谱、年表、栏目、统计、随机阅读和分享。
- `account/`：登录、注册、账户设置和班级身份绑定；激活只在账户页完成。
- `editorial/`：投稿素材、史事与栏目编纂、审核和版本生命周期。
- `admin/`：人物、名册、系统设置与综合管理工作区。
- `information/`：指南、免责声明、加入方式等内容页。

颜色、间距、字体和语义状态集中在 `frontend/src/styles/theme.css` 与公共样式；
`features/` 下的 CSS 保留各页面的阅读和业务特色，不强制统一页面版式。

## 状态、API 与浏览器能力

业务数据通过 `frontend/src/api/` 的同源 API 客户端、TanStack Query 和响应
schema 处理。`frontend/src/session/` 管理已验证身份、权限范围、请求取消及
身份切换后的缓存隔离；组件卸载和身份变化会清理订阅、未完成请求与临时状态。
班级身份状态始终来自服务端：`/api/auth/me` 保持原有响应契约；账户组件另以
`GET /api/auth/roster/identity` 读取本人名册资料，并用已登录会话调用
`POST /api/auth/roster/activate` 只接收完整考号和准确姓名；名册匹配、次数限制和
单次绑定由服务端 D1 操作执行；MCP scope 与契约不变。

角色能力与班级内容访问等级分开。Pages Functions 与 Worker 的 `ROLE_LEVELS` 将
`Chairperson` 和 `ExecutiveDeputyChair` 映射到 5；服务端以角色计算委员会管理时的
有效内容访问能力，不改写 `users.access_level`。React 的 `committee-roles.ts` 使用
同一角色映射显示“委员会最高权限”，并驱动最高权限专属入口。

源码不使用 iframe、`innerHTML`、`insertAdjacentHTML` 或 React HTML 字符串渲染。
Canvas 只用于 `PeopleGraph` 的关系图绘制和 `ShareRecord` 的分享图片；生成、
下载和清理均从这些 React 组件的事件与生命周期发起。下载链接使用短暂的
`<a>` 浏览器对象 URL；它们不负责页面结构渲染。对应的静态架构门禁在
`npm run check:feature-parity`，业务行为证据列于
[`feature-parity-contract.json`](../qa/feature-parity-contract.json)。

史事分享在原 `ShareRecord` 入口独立以匿名请求重新核查母史事及可公开阅读版本，
仅为已审定的零级母史事与已发布的零级版本生成图片。独立本地 Canvas 史页模板
使用 1200 px 版心、随内容自动增高、卷首/卷身/卷末三段装帧，并输出该公开版本的
正文、非空史评及史官注释；原文二维码在浏览器内编码，不请求第三方服务。
单页不超过 4096 px；超长内容分页并将完整 PNG 页合为一个 ZIP 下载，
避免移动浏览器拦截多个自动下载。输出字体复用本机可用中文宋体/无衬线字体与
页面字体加载状态，不联网下载字体，也不将界面导航及评论控件导出。

## 生产构建

根命令 `npm run build:pages:react` 安装前端 lockfile 并执行严格类型检查、Vite
构建及产物安全扫描；完整业务体积预算由 `npm --prefix frontend run build` 和独立 CI 检查执行。Cloudflare Pages 输出目录固定为
`frontend/dist`；旧版 `history/` 与 `dist/release` 不参与生产构建。正式上传把
该 SHA 的 Pages Functions 一并打包，生产 D1 与既有项目绑定保持不变。
具体发布命令见
[`React Pages 构建与发布约定`](../operations/react-pages-build.md)。
