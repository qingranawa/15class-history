import { Link } from "@tanstack/react-router";
import { useState } from "react";
import type { ReactNode } from "react";
import { getLegacyPage } from "@/app/legacy-routing";
import type { LegacySearch } from "@/app/legacy-routing";
import { useSession } from "@/session/session-context";

type AppShellProps = {
  pathname: string;
  search: LegacySearch;
  children: ReactNode;
};

const primaryLinks = [
  { path: "submit.html", label: "提交草稿" },
  { path: "disclaimer.html", label: "免责声明" },
  { path: "guide.html", label: "指南" },
] as const;

export function AppShell({ pathname, children }: AppShellProps) {
  const { snapshot, signOut } = useSession();
  const [signOutPending, setSignOutPending] = useState(false);
  const isHome = pathname === "/";
  const legacyPath = pathname.replace(/^\/history\//, "").replace(/^\//, "");
  const activeLegacyPage = getLegacyPage(legacyPath);
  const isLogin =
    activeLegacyPage?.title === getLegacyPage("login.html")?.title;

  return (
    <div className="app-shell">
      <a className="skip-link" href="#main-content">
        跳转到主内容
      </a>

      <header className="site-header">
        <div className="site-header__inner">
          <Link className="site-brand" to="/" search={() => ({})}>
            15班史记
          </Link>

          <nav className="site-navigation" aria-label="班史辅助导航">
            <ul className="site-navigation__list">
              <li>
                <Link
                  className={`site-navigation__link${isHome ? " is-active" : ""}`}
                  to="/"
                  search={() => ({})}
                  aria-current={isHome ? "page" : undefined}
                >
                  首页
                </Link>
              </li>
              {primaryLinks.map((item) => {
                const active =
                  activeLegacyPage?.title === getLegacyPage(item.path)?.title;
                return (
                  <li key={item.path}>
                    <a
                      className={`site-navigation__link${active ? " is-active" : ""}`}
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

          {snapshot.status === "restoring" ? (
            <span
              className="site-session-status"
              role="status"
              aria-live="polite"
            >
              正在确认登录状态
            </span>
          ) : snapshot.identity ? (
            <div className="site-account-status">
              <div className="site-account-status__identity">
                <span className="site-account-status__name">
                  当前账户：{snapshot.identity.username}
                </span>
                <span className="site-account-status__permission">
                  服务端角色：{snapshot.identity.role} · 权限级别：
                  {snapshot.identity.accessLevel}
                </span>
              </div>
              <button
                className="site-account-status__button"
                disabled={signOutPending}
                onClick={async () => {
                  setSignOutPending(true);
                  try {
                    await signOut();
                  } finally {
                    setSignOutPending(false);
                  }
                }}
                type="button"
              >
                {signOutPending ? "正在退出" : "退出登录"}
              </button>
            </div>
          ) : (
            <a
              className="site-login-link"
              href="/login.html"
              aria-current={isLogin ? "page" : undefined}
            >
              登录
            </a>
          )}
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
                <a className="text-link" href={`/${path}`}>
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
