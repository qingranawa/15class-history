# React 共享 UI 组件

业务组件应从 `src/components/ui/` 引用共享交互原语。基础组件允许使用语义正确的原生 HTML 元素。业务页面不得直接重复封装表单控件、按钮、Tabs 或通用请求状态。`npm run check:ui-components` 会阻止功能页重新直接使用原生 `button`、`select`、`input`、`textarea`。

## 页面与控件审计

| 页面/区域 | 入口与主要文件 | 原有实现及样式风险 | 共享组件与迁移状态 |
|---|---|---|---|
| 首页档案 | `features/records/ArchiveHome.tsx`, `ArchiveFilters.tsx`, `RecordOrdering.tsx` | 原生筛选面板、排序选择器、二态布局按钮，曾独立使用按钮 CSS | `Button`、Radix `Select`、`Toggle`、`ToggleGroup`、`Dialog`；站内链接用 React Router 的 `Link`，程序化导航用 `useNavigate` |
| 年表与史书栏目 | `features/records/ReadingSections.tsx`, `ChapterCards.tsx`, `ArchiveTimeline.tsx` | 年份/学期/来源筛选、独立按钮和请求状态 | `NumberInput`、`Select`、`FormField`、`Button`、`EmptyState`、`ErrorState`、`LoadingState`；同类史事卡片复用 `ArchiveTimelineItem` 与 `ArchiveTimelineContent` 的日期图标、时间节点、标题、摘要和阅读动作。章节保持正常文档流，只有常规史事时间轴使用测位（含双列）；列传、专题与人物保留各自的内容结构。 |
| 统计 | `features/records/ArchiveStats.tsx`, `archive-insights.css` | 旧按钮切换器以 `aria-pressed` 样式控制状态 | `Tabs`、`TabsList`、`TabsTrigger`、`TabsContent`、共享请求状态；图表数据点用 `Button` |
| 史事浏览与阅读 | `ArchiveRecordListing.tsx`, `ArchiveReader.tsx`, `RecordVersions.tsx`, `RecordRelations.tsx`, `ChapterReader.tsx` | 原生按钮及重复请求错误卡片 | `Button`、共享 `Tabs`、`EmptyState`、`ErrorState`、`LoadingState` |
| 搜索及品读 | `ArchiveSearch.tsx`, `ArchiveSearchEntry.tsx`, `RandomReading.tsx` | 表单按钮和结果异常状态样式分散 | `Input`、`Button`、`ErrorState`、`LoadingState` |
| 人物、图谱、评论和分享 | `People.tsx`, `PeopleGraph.tsx`, `LocalComments.tsx`, `ShareRecord.tsx` | 排序/筛选/图谱操作按钮及加载错误样式不同 | `Input`、`Textarea`、`Button`、`ErrorState`、`EmptyState`、`LoadingState` |
| 账户与认证 | `features/account/AccountPage.tsx`, `LoginPage.tsx` | 多处表单控件与自定义登录/注册 tabs | `Input`、`Textarea`、`Button`、`Tabs`、`ErrorState`、`EmptyState`、`LoadingState` |
| 编纂与管理 | `features/editorial/*.tsx`, `features/admin/*.tsx` | 编辑表单、后台认证和内容切换控件分散 | `Input`、`NumberInput`、`Select`、`Textarea`、`Checkbox`、`Button`、`Tabs`、共享状态组件 |
| 信息页面 | `features/information/InformationPage.tsx`, `InformationLayout.tsx` | 指南、投稿说明及加入我们曾各自维护外层布局及面板形状 | `InformationLayout` 复用信息页版式，`InformationSurface` 提取原指南面板的公共边框及圆角；业务区块布局不强行容器化，交互仍使用共享 `Button` 与 `Link` |
| 全局壳层和提示 | `components/shared/AppShell.tsx`, `SessionNotice.tsx` | 原生按钮和各自的反馈处理 | `Button`、统一会话恢复入口；业务反馈在相应页面或控件内显示 |

## 共享组件清单

| 组件 | 用途与当前状态 |
|---|---|
| `Button` | 默认、描边、幽灵、危险及保持业务 CSS 的 `unstyled` 变体；图标按钮复用 `size="icon"` 或业务样式钩子，不另建 `IconButton` |
| `Input` / `NumberInput` / `Textarea` / `Checkbox` / `PasswordInput` | 封装原生语义控件，统一表单样式与状态；密码框保留显示/隐藏控制 |
| Radix `Select` | 主题化菜单、键盘选择和选中勾号，用于首页排序等场景；表单通过 `FormSelect` 或 `FieldSelect` 复用同一原语 |
| `Toggle` / `ToggleGroup` | 复用 Radix 的二态和分段选择，用于首页升降序与单双排工具栏 |
| `Tabs` | 共享 roving focus、方向键/Home/End、选中语义和内容面板；统计、认证、版本面板 |
| `Dialog` | 复用原生模态对话框，提供焦点管理、Escape、遮罩关闭；随机品读、图谱和编辑器使用对话框，移动栏目使用同一组件的 `presentation="drawer"` |
| `SearchToolbar` | 后台查询工具栏、共享搜索对话框、条件暂存与应用、紧凑标签及结果反馈；查询不注册为编辑草稿，保留真实业务权限和已有离页保护。 |
| `ErrorState` / `EmptyState` / `LoadingState` / `Spinner` | 请求失败、空结果与加载的独立语义，共用视觉和重试按钮 |
| `FormField` | 标签及表单字段布局，目前用于年表年份/学期/来源筛选 |
| `Skeleton` | 共享骨架，用于档案列表、章节、统计、人物、账户及编纂后台等页面。 |
| `ToastProvider` | 保留短时操作反馈组件与基础验收夹具；当前生产路由未挂载。 |

RadioGroup、Switch、Tooltip、DropdownMenu、Badge、Card、Separator 尚无需要新增的独立实际场景，暂不引入空壳组件。头像菜单、Popover 及阅读器结构保留各自的业务语义。原生 `details`/`summary`、只读文本、`form`、`fieldset`、`label`、适配器所需的 `option`、共享原语内部的 `dialog` 和数据表语义不机械替换。

## 旧样式与例外

- `archive-insights.css` 的统计选择器已只保留布局，选中、焦点及控件基线由共享 Tabs 管理。
- 业务中原有 `.className` 样式钩子仍用于版式和特定语义。按钮原语通过 `variant="unstyled"` 保持这些局部呈现，通用按钮变体用于新控件。
- 状态反馈只将读取/加载异常迁入 `ErrorState`。权限拒绝、不可编辑说明、表单校验和保存冲突仍在其业务上下文内显示，避免伪装为空数据。
- 图表点位、排序操作、图谱节点等仍是业务专用按钮，交互元素统一由共享 `Button` 提供。

## 预览与验证

开发环境运行 `npm run dev` 后打开 `/__ui-preview`，可切换明暗主题、查看按钮/表单/标签页/状态及共享对话框。生产构建不渲染此预览路由。

运行 `npm run check:ui-components` 检查页面没有重新引入散落的原生交互控件。`npm run build` 自动执行该检查及项目既有的类型、产物和性能预算检查。

## 前台面包屑导航

`src/components/shared/Breadcrumb.tsx` 是前台独立页面的共同导航组件。首节点固定为首页；传入明确的真实业务父级 `parents: { label, to }[]`，末节点 `current` 仅展示当前名称、不可点击。不得按 URL 片段猜测业务名称。动态名称仅来自已经允许呈现的数据；加载错误或无访问权限时采用泛化名称，不显示内部编号或猜测标题。账户移动子页可选 `mobileParentOnly`，桌面仍显示完整层级，移动只展示最近父级。

覆盖映射：

- 首页 `/` 及卷目切换不显示面包屑；史事、列传、委员会史、专题史及人物阅读工作区按真实档案类别与授权标题构建父级。阅读对话框的关闭、上一篇／下一篇属于独立交互，仍保留。
- `/announcements`、`/announcements/:id`、`/announcements/documents`、`/announcements/documents/:id`：公告与文件、文件目录及授权动态详情。
- `/rights`、`/rights/ticket`、全部已有具体办理事项及结果页、`/rights/records`、`/rights/query`、`/rights/report`、监护同意确认和旧路由兼容：权利保障、业务大厅、实际办理事项。
- `/joinus`、`/joinus/apply` 及个人申请详情：加入我们、岗位申请、本人申请；`/submit`、`/contribute`、`/guide`、`/principle` 独立页。
- `/login` 的登录及注册状态、`/account` 账户概览与工单、`/mcp-connect`、`/authorize-agent`、`/editorial` 本人列传、未找到页面。管理后台内部工作台、退出编辑、程序性关闭和失败恢复不作为前台普通返回导航移除。

不改变原路由、业务权限、表单和记录数据。
