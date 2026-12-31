import { Breadcrumb } from "@/components/shared/Breadcrumb";

export function NotFoundPage() {
  return (
    <section className="content-panel" aria-labelledby="not-found-title">
      <Breadcrumb current="未找到页面" />
      <p className="eyebrow">班史 2.0 · 页面导航</p>
      <h1 id="not-found-title">未找到页面</h1>
      <p>请检查链接，或从班史首页继续浏览。</p>
    </section>
  );
}
