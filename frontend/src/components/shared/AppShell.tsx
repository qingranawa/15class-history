import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { getLegacyPage, isLegacyPagePath } from "@/app/legacy-routing";
import type { LegacySearch } from "@/app/legacy-routing";
import { useSession } from "@/session/session-context";
import { canSignOutWithUnsavedWork } from "@/app/before-session-exit";
import { SessionNotice } from "./SessionNotice";
import { isStaffRole, permissionLabel } from "@/session/staff-roles";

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
  const isHome = pathname === "/";
  const legacyPath = pathname.replace(/^\/history\//, "").replace(/^\//, "");
  const activeLegacyPage = getLegacyPage(legacyPath);
  const accountPath = "/account";
  const isLogin =
    activeLegacyPage?.title === getLegacyPage("login.html")?.title;
  const accountLayout = snapshot.identity
    ? "authenticated"
    : snapshot.fault
      ? "fault"
      : snapshot.status === "restoring"
        ? "restoring"
        : "anonymous";

  if (isLegacyPagePath(pathname, "admin.html")) {
    return (
      <>
        <a className="skip-link" href="#main-content">跳转到管理工作区</a>
        <main id="main-content" className="admin-surface" tabIndex={-1}><SessionNotice />{children}</main>
      </>
    );
  }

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

          <div
            className={`site-header__account-area site-account-status${
              accountLayout === "authenticated" || accountLayout === "fault"
                ? " is-expanded"
                : ""
            }`}
            data-layout={accountLayout}
          >
            <SessionNotice />
            {snapshot.identity ? (
              <>
                <div className="site-account-status__identity">
                  <span className="site-account-status__name">
                    当前账户：{snapshot.identity.username}
                  </span>
                  <span className="site-account-status__permission">
                    服务端角色：{snapshot.identity.role} · 权限：
                    {permissionLabel(
                      snapshot.identity.role,
                      snapshot.identity.accessLevel,
                    )}
                  </span>
                </div>
                <a
                  className="site-account-status__entry"
                  href={accountPath}
                  aria-current={pathname === "/account" ? "page" : undefined}
                >
                  账户
                </a>
                {isHome && isStaffRole(snapshot.identity.role) && (
                  <a className="site-account-status__entry" href="/admin.html">
                    管理
                  </a>
                )}
                <button
                  className="site-account-status__button"
                  onClick={() => {
                    if (canSignOutWithUnsavedWork()) void signOut();
                  }}
                  type="button"
                >
                  退出登录
                </button>
              </>
            ) : snapshot.status === "restoring" && !snapshot.fault ? (
              <span
                className="site-session-status"
                role="status"
                aria-live="polite"
              >
                正在确认登录状态
              </span>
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
        </div>
      </header>

      <main id="main-content" className="main-content" tabIndex={-1}>
        {children}
      </main>

      <footer className="site-footer">
        <p>
          © {new Date().getFullYear()} 壹拾伍班班史编纂委员会{" "}
          <span className="site-footer__era">· 岁在丙午</span>
        </p>
        <p className="site-footer__motto">—— 笔落惊风雨，史成泣鬼神 ——</p>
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
