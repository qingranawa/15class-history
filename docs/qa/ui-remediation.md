# UI 整改与本地视觉验收

## 共享组件与实际使用

| 组件 | 本轮接入位置 | 实现与边界 |
| --- | --- | --- |
| `FieldSelect` | `ReadingSections`、`People`、`SearchModeSelector`、`OrderSortSelect` | 复用 Radix Select，提供选中标记、键盘操作和弹层定位。弹窗内通过 `SelectPortalContext` 保持弹层处于原生模态对话框内。 |
| `Tabs` | `ArchiveStats`、`LoginPage` | 使用现有共享标签页及其键盘交互。 |
| `Toggle`、`ToggleGroup` | `SearchModeSelector`、`OrderToggles` | 复用 Radix Toggle 和 Toggle Group，统一分段选项的选中和焦点样式。 |
| `Button` | 年表筛选、人物工具栏、搜索与随机品读、登录 | 统一操作层级，保留各页面的布局。 |
| `Dialog` | `ArchiveSearch`、`RandomReading` | 复用共享模态对话框，统一标题、关闭按钮及视口限制。 |
| `Input`、`NumberInput`、`FormField` | 登录、年表筛选及搜索 | 保留原生输入语义，统一样式与标签。 |
| `EmptyState`、`ErrorState`、`LoadingState` | 栏目、统计、搜索和随机品读 | 完整栏目使用居中状态，弹窗使用紧凑布局。错误保留重试语义。 |

其他管理表单继续使用既有控件，避免本轮整改改变管理流程。`components/ui/controls.tsx` 中的原生 `Select` 仍供这些表单使用。

## 启动隔离视觉预览

在仓库根目录运行以下命令。该模式只为 Vite 开发服务器提供只读合成数据，无法进行真实认证或写入。

```powershell
npm --prefix frontend run dev:visual -- --port 4174
```

访问 `http://127.0.0.1:4174`。生产构建不会启用该中间件。

## 使用本地 Worker 和 D1 联调

使用已安装的 Wrangler。以下命令把数据库放在独立的临时目录，所有数据库操作均指定 `--local`。新建目录后运行初始化命令，再按需写入本地测试数据。

```powershell
$state = Join-Path $env:TEMP ('15class-local-' + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $state | Out-Null
wrangler d1 execute 15class-history-db --local --config worker/wrangler.toml --persist-to $state --file worker/schema.sql
wrangler dev --local --config worker/wrangler.toml --persist-to $state --port 8789
```

在另一个终端启动前端。

```powershell
$env:LOCAL_API_ORIGIN = 'http://127.0.0.1:8789'
npm --prefix frontend run dev -- --port 4176
```

访问 `http://127.0.0.1:4176`。Vite 将 `/api` 转发至本地 Worker。Pages Functions 使用仓库中的 `functions/api/[[path]].js`，生产环境的路由与绑定仍由 Pages 配置决定。真实登录需要单独配置本地认证环境，本轮仅验证匿名数据链路。

## 浏览器对照材料

已生成的本机截图和对照页位于 `frontend/.ui-review/index.html`，该目录不进入版本控制。对照页包含修改前后截图、登录设计稿及加载、正常、空、错误状态截图。点击图片可查看原尺寸。

启动视觉预览后，可运行以下命令重新生成修改后截图和状态截图。

```powershell
node frontend/scripts/capture-ui-review.mjs after
node frontend/scripts/capture-ui-states.mjs
```

对照页生成脚本需要 `before` 和 `after` 截图目录。修改前截图应从独立的基线工作区生成，避免覆盖当前工作区。`UI_REVIEW_URL` 可指定预览地址，`UI_REVIEW_TARGET` 可指定本地设计稿图片路径。

```powershell
node frontend/scripts/build-ui-review-index.mjs
```
