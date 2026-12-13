import { createRoute, useSearch } from "@tanstack/react-router";
import { useEffect } from "react";
import { getLegacyView, type LegacySearch } from "@/app/legacy-routing";
import { rootRoute } from "./__root";

function HomePage() {
  const search = useSearch({ from: indexRoute.id }) as LegacySearch;
  const view = getLegacyView(search.view);

  useEffect(() => {
    document.title = "15班史记 · 数字班史与档案";
  }, []);

  return (
    <section className="content-panel" aria-labelledby="home-title">
      <p className="eyebrow">React 迁移 · 公共应用外壳</p>
      <h1 id="home-title">15班史记</h1>
      <p>
        此批次接入全局导航与历史地址兼容。当前栏目状态由 URL 中的
        <code>view</code> 参数保留；业务页面及档案数据尚未迁入此批次。
      </p>
      <dl className="route-state">
        <div>
          <dt>当前栏目</dt>
          <dd>{view.label}</dd>
        </div>
        {search.grade !== undefined && (
          <div>
            <dt>历史学期参数</dt>
            <dd>{String(search.grade)}</dd>
          </div>
        )}
      </dl>
      <p className="migration-notice" role="status">
        当前 React
        预览不加载生产史事、私有档案或合成业务数据；未迁移的业务仍在当前生产旧版中。
      </p>
    </section>
  );
}

export const indexRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/",
  component: HomePage,
});
