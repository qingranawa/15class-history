import { Link } from "@tanstack/react-router";
import {
  lazy,
  Suspense,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { getLegacyPage } from "@/app/legacy-routing";
import type { LegacySearch } from "@/app/legacy-routing";
import { useSession } from "@/session/session-context";

import { SessionNotice } from "./SessionNotice";

import { Button } from "@/components/ui/button";

const AccountMenu = lazy(() =>
  import("./AccountMenu").then(({ AccountMenu }) => ({ default: AccountMenu })),
);

type AppShellProps = {
  pathname: string;
  search: LegacySearch;
  children: ReactNode;
};

const primaryLinks = [
  { path: "submit.html", label: "提交草稿" },
  { path: "/principle", label: "编纂宪章" },
  { path: "guide.html", label: "指南" },
] as const;

function MenuIcon() {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
    >
      <path d="M4 7h16M4 12h16M4 17h16" />
    </svg>
  );
}

function AccountIcon() {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <circle cx="12" cy="8" r="3.25" />
      <path d="M5.5 20a6.5 6.5 0 0 1 13 0" />
    </svg>
  );
}

export function AppShell({ pathname, children }: AppShellProps) {
  const { snapshot } = useSession();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const headerRef = useRef<HTMLElement>(null);
  const menuButtonRef = useRef<HTMLButtonElement>(null);
  const isHome = pathname === "/";
  const legacyPath = pathname.replace(/^\/history\//, "").replace(/^\//, "");
  const activeLegacyPage = getLegacyPage(legacyPath);
  const isLogin =
    activeLegacyPage?.title === getLegacyPage("login.html")?.title;
  const accountLayout = snapshot.identity
    ? "authenticated"
    : snapshot.fault
      ? "fault"
      : snapshot.status === "restoring"
        ? "restoring"
        : "anonymous";

  useEffect(() => {
    if (!mobileMenuOpen) return;
    const closeOnOutsidePointer = (event: PointerEvent) => {
      if (
        event.target instanceof Node &&
        !headerRef.current?.contains(event.target)
      ) {
        if (
          document.activeElement &&
          headerRef.current
            ?.querySelector(".site-navigation")
            ?.contains(document.activeElement)
        ) {
          menuButtonRef.current?.focus({ preventScroll: true });
        }
        setMobileMenuOpen(false);
      }
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      setMobileMenuOpen(false);
      menuButtonRef.current?.focus({ preventScroll: true });
    };
    document.addEventListener("pointerdown", closeOnOutsidePointer);
    document.addEventListener("keydown", closeOnEscape);
    return () => {
      document.removeEventListener("pointerdown", closeOnOutsidePointer);
      document.removeEventListener("keydown", closeOnEscape);
    };
  }, [mobileMenuOpen]);

  const closeMobileMenu = () => {
    if (!mobileMenuOpen) return;
    setMobileMenuOpen(false);
    menuButtonRef.current?.focus({ preventScroll: true });
  };

  return (
    <div className="app-shell">
      <a className="skip-link" href="#main-content">
        跳转到主内容
      </a>

      <header
        ref={headerRef}
        className="site-header"
        data-menu-open={mobileMenuOpen}
        onClick={(event) => {
          if (event.target === event.currentTarget && mobileMenuOpen) {
            setMobileMenuOpen(false);
            menuButtonRef.current?.focus({ preventScroll: true });
          }
        }}
      >
        <div className="site-header__inner">
          <Link
            className="site-brand"
            to="/"
            search={() => ({})}
            onClick={closeMobileMenu}
          >
            <span className="site-brand__mark" aria-hidden="true">
              15
            </span>
            <span>15班史记</span>
          </Link>

          <nav
            id="site-navigation-list"
            className="site-navigation"
            aria-label="班史辅助导航"
            data-open={mobileMenuOpen}
          >
            <ul className="site-navigation__list">
              <li>
                <Link
                  className={`site-navigation__link${isHome ? " is-active" : ""}`}
                  to="/"
                  search={() => ({})}
                  aria-current={isHome ? "page" : undefined}
                  onClick={closeMobileMenu}
                >
                  首页
                </Link>
              </li>
              {primaryLinks.map((item) => {
                const isPrinciple = item.path === "/principle";
                const active = isPrinciple
                  ? pathname === "/principle"
                  : activeLegacyPage?.title === getLegacyPage(item.path)?.title;
                return (
                  <li key={item.path}>
                    {isPrinciple ? (
                      <Link
                        className={`site-navigation__link${active ? " is-active" : ""}`}
                        to="/principle"
                        aria-current={active ? "page" : undefined}
                        onClick={closeMobileMenu}
                      >
                        {item.label}
                      </Link>
                    ) : (
                      <a
                        className={`site-navigation__link${active ? " is-active" : ""}`}
                        href={`/${item.path}`}
                        aria-current={active ? "page" : undefined}
                        onClick={closeMobileMenu}
                      >
                        {item.label}
                      </a>
                    )}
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
            <SessionNotice display="compact" />
            {snapshot.identity ? (
              <Suspense
                fallback={
                  <span className="site-session-status" role="status">
                    正在加载账户菜单
                  </span>
                }
              >
                <AccountMenu />
              </Suspense>
            ) : snapshot.status === "restoring" ? (
              !snapshot.fault && (
                <span
                  className="site-session-status"
                  role="status"
                  aria-live="polite"
                >
                  正在确认登录状态
                </span>
              )
            ) : (
              <a
                className="site-login-link"
                href="/login"
                aria-current={isLogin ? "page" : undefined}
              >
                <AccountIcon />
                <span>登录</span>
              </a>
            )}
            <Button
              variant="unstyled"
              ref={menuButtonRef}
              className="site-menu-toggle"
              type="button"
              aria-label={mobileMenuOpen ? "关闭导航菜单" : "打开导航菜单"}
              aria-expanded={mobileMenuOpen}
              aria-controls="site-navigation-list"
              onClick={() => setMobileMenuOpen((open) => !open)}
            >
              <MenuIcon />
            </Button>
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
