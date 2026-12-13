import {
  createRoute,
  Link,
  useNavigate,
  useSearch,
} from "@tanstack/react-router";
import { useEffect } from "react";
import {
  getLegacyView,
  LEGACY_GRADES,
  LEGACY_VIEWS,
  updateLegacyViewSearch,
  type LegacyGrade,
  type LegacySearch,
} from "@/app/legacy-routing";
import { rootRoute } from "./__root";

function HomeViewNavigation({ search }: { search: LegacySearch }) {
  const navigate = useNavigate();
  const activeView = getLegacyView(search.view).value;

  return (
    <nav className="home-view-navigation" aria-label="史事与栏目">
      <ul className="home-view-navigation__list">
        {LEGACY_VIEWS.map((view) => {
          if (view.value === "grade") {
            return (
              <li className="home-grade-group" key={view.value}>
                <label
                  className="home-grade-group__label"
                  htmlFor="grade-navigation"
                >
                  学期
                </label>
                <select
                  className="home-grade-select"
                  id="grade-navigation"
                  aria-label="选择学期"
                  value={
                    search.view === "grade" &&
                    typeof search.grade === "string" &&
                    LEGACY_GRADES.includes(search.grade as LegacyGrade)
                      ? search.grade
                      : ""
                  }
                  onChange={(event) => {
                    const grade = event.currentTarget.value as LegacyGrade;
                    void navigate({
                      to: "/",
                      search: (previous) => ({
                        ...updateLegacyViewSearch(previous, "grade"),
                        grade,
                      }),
                    });
                  }}
                >
                  <option value="" disabled>
                    选择
                  </option>
                  {LEGACY_GRADES.map((grade) => (
                    <option key={grade} value={grade}>
                      {grade}
                    </option>
                  ))}
                </select>
              </li>
            );
          }

          const active =
            typeof search.view === "string" && activeView === view.value;
          return (
            <li key={view.value}>
              <Link
                className={`home-view-navigation__link${active ? " is-active" : ""}`}
                to="/"
                search={(previous) =>
                  updateLegacyViewSearch(previous, view.value)
                }
                aria-current={active ? "page" : undefined}
              >
                {view.label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

function HomePage() {
  const search = useSearch({ from: indexRoute.id }) as LegacySearch;
  const view = getLegacyView(search.view);

  useEffect(() => {
    document.title = "15班史记 · 数字班史与档案";
  }, []);

  return (
    <>
      <HomeViewNavigation search={search} />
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
    </>
  );
}

export const indexRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/",
  component: HomePage,
});
