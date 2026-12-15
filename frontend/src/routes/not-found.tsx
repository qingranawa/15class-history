import { Link } from "@tanstack/react-router";

export function NotFoundPage() {
  return (
    <section className="content-panel" aria-labelledby="not-found-title">
      <p className="eyebrow">班史 2.0 · 页面导航</p>
      <h1 id="not-found-title">未找到页面</h1>
      <p>请检查链接，或从班史首页继续浏览。</p>
      <Link className="text-link" to="/" search={() => ({ view: "zhengshi" })}>
        返回班史首页
      </Link>
    </section>
  );
}
