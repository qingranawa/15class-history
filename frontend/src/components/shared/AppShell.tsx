import { Link, useNavigate } from "@tanstack/react-router";
import type { ReactNode } from "react";
import {
  getLegacyPage,
  getLegacyView,
  LEGACY_GRADES,
  LEGACY_VIEWS,
  updateLegacyViewSearch,
  type LegacyGrade,
  type LegacySearch,
} from "@/app/legacy-routing";

type AppShellProps = {
  pathname: string;
  search: LegacySearch;
  children: ReactNode;
};

const utilityLinks = [
  { path: "submit.html", label: "提交草稿" },
  { path: "account.html", label: "账户" },
  { path: "guide.html", label: "指南" },
  { path: "disclaimer.html", label: "免责声明" },
  { path: "login.html", label: "登录" },
] as const;

export function AppShell({ pathname, search, children }: AppShellProps) {
  const navigate = useNavigate();
  const isHome = pathname === "/";
  const homeActive = isHome && search.view === undefined;
  const activeView = getLegacyView(search.view).value;
  const legacyPath = pathname.replace(/^\/history\//, "").replace(/^\//, "");
  const activeLegacyPage = getLegacyPage(legacyPath);

  return (
    <div className="app-shell">
      <a className="skip-link" href="#main-content">
        跳转到主内容
      </a>

      <header className="site-header">
        <div className="site-header__inner">
          <div className="site-header__brand-row">
            <div className="site-brand-lockup">
              <Link
                className="site-brand"
                to="/"
                search={() => ({})}
              >
                15班史记
              </Link>
              <span className="site-brand__subtitle">2025级十五班 · 数字班史</span>
            </div>
          </div>

          <nav className="site-navigation" aria-label="班史主要栏目">
            <ul className="site-navigation__list">
              <li>
                <Link
                  className={`site-navigation__link${homeActive ? " is-active" : ""}`}
                  to="/"
                  search={() => ({})}
                  aria-current={homeActive ? "page" : undefined}
                >
                  首页
                </Link>
              </li>
              {LEGACY_VIEWS.map((view) => {
                if (view.value === "grade") {
                  return (
                    <li className="site-grade-group" key={view.value}>
                      <label
                        className="site-grade-group__label"
                        htmlFor="grade-navigation"
                      >
                        学期
                      </label>
                      <select
                        className="site-grade-select"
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
                              ...updateLegacyViewSearch(
                                isHome ? previous : {},
                                "grade",
                              ),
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
                  isHome &&
                  typeof search.view === "string" &&
                  activeView === view.value;
                return (
                  <li key={view.value}>
                    <Link
                      className={`site-navigation__link${active ? " is-active" : ""}`}
                      to="/"
                      search={(previous) =>
                        updateLegacyViewSearch(
                          isHome ? previous : {},
                          view.value,
                        )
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

          <nav className="site-utility-navigation" aria-label="投稿与帮助">
            <ul className="site-utility-navigation__list">
              {utilityLinks.map((item) => {
                const active =
                  activeLegacyPage?.title === getLegacyPage(item.path)?.title;
                return (
                  <li key={item.path}>
                    <a
                      className={`utility-link${active ? " is-active" : ""}`}
                      href={`/${item.path}`}
                      aria-current={active ? "page" : undefined}
                    >
                      {item.label}
                    </a>
                  </li>
                );
              })}
            </ul>
          </nav>
        </div>
      </header>

      <main id="main-content" className="main-content" tabIndex={-1}>
        {children}
      </main>

      <footer className="site-footer">
        <p>壹拾伍班班史编纂委员会 · 数字班史与档案</p>
        <nav aria-label="其他信息">
          <ul className="site-footer__links">
            {["contribute.html", "joinus.html"].map((path) => (
              <li key={path}>
                <a
                  className="text-link"
                  href={`/${path}`}
                >
                  {getLegacyPage(path)?.title}
                </a>
              </li>
            ))}
          </ul>
        </nav>
      </footer>
    </div>
  );
}
