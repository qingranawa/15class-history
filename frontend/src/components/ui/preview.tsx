import { useEffect, useState } from "react";
import { Button } from "./button";
import { Checkbox, Input, NumberInput, Select, Textarea, FormField } from "./controls";
import { ErrorState, EmptyState, LoadingState, Spinner } from "./states";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "./tabs";
import { Dialog } from "./dialog";
import "@/styles/ui-preview.css";

export function UiPreview() {
  const [theme, setTheme] = useState<"light" | "dark">("dark");
  const [tab, setTab] = useState("controls");
  const [dialogOpen, setDialogOpen] = useState(false);
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    return () => { delete document.documentElement.dataset.theme; };
  }, [theme]);
  return <main className="ui-preview" data-theme={theme}>
    <header><div><p>15班史记 · 开发工具</p><h1>共享界面组件</h1></div>
      <Button variant="outline" onClick={() => setTheme(theme === "dark" ? "light" : "dark")}>切换至{theme === "dark" ? "浅色" : "深色"}主题</Button>
    </header>
    <Tabs value={tab} onValueChange={setTab} ariaLabel="组件预览分类">
      <TabsList>{([ ["controls", "表单与按钮"], ["states", "状态反馈"] ] as const).map(([value, label]) => <TabsTrigger key={value} value={value}>{label}</TabsTrigger>)}</TabsList>
      <TabsContent value="controls"><section className="ui-preview__grid">
        <article><h2>操作</h2><div className="ui-preview__row"><Button>主要操作</Button><Button variant="outline">次要操作</Button><Button variant="ghost">轻操作</Button><Button disabled>不可用</Button></div></article>
        <article><h2>表单控件</h2><div className="ui-preview__fields">
          <FormField label="文本输入"><Input placeholder="输入内容" /></FormField>
          <FormField label="年份"><NumberInput defaultValue={2026} /></FormField>
          <FormField label="下拉选择"><Select defaultValue="all"><option value="all">全部</option><option>正史</option></Select></FormField>
          <FormField label="多行文本"><Textarea rows={3} placeholder="补充说明" /></FormField>
          <label className="ui-preview__check"><Checkbox />确认已阅读</label>
        </div><Button variant="outline" onClick={() => setDialogOpen(true)}>打开对话框</Button></article>
      </section></TabsContent>
      <TabsContent value="states"><section className="ui-preview__grid">
        <article><h2>加载与空数据</h2><LoadingState /><EmptyState title="暂无相关资料" description="新资料加入后会显示在这里。" /></article>
        <article><h2>错误与操作中</h2><ErrorState title="暂时无法加载内容" description="检查网络后重试。" onRetry={() => {}} /><p>操作中 <Spinner label="正在保存" /></p></article>
      </section></TabsContent>
    </Tabs>
    <Dialog open={dialogOpen} onOpenChange={setDialogOpen} title="对话框示例" description="复用现有 Dialog 组件并保持主题令牌。">
      <Button onClick={() => setDialogOpen(false)}>关闭</Button>
    </Dialog>
  </main>;
}
