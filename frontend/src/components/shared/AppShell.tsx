import "./app-shell.css";
import "./brand-numerals.css";
import { Link } from "react-router";
import {
  lazy,
  Suspense,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type ComponentType,
  type MouseEvent,
} from "react";
import { ArrowUpRight, Menu, UserRound, X } from "lucide-react";
import { useSession } from "@/session/session-context";

import { SessionNotice } from "./SessionNotice";
import { SiteFooter } from "./SiteFooter";
import { volumeIdentity } from "./volume-identity";

import { Button } from "@/components/ui/button";

const AccountMenu = lazy(() =>
  import("./AccountMenu").then(({ AccountMenu }) => ({ default: AccountMenu })),
);

type AppShellProps = {
  pathname: string;
  children: ReactNode;
};

const primaryLinks = [
  { path: "/", label: "首页", number: "壹" },
  { path: "/announcements", label: "公告", number: "贰" },
  { path: "/submit", label: "提交草稿", number: "叁" },
  { path: "/principle", label: "编纂宪章", number: "肆" },
  { path: "/guide", label: "指南", number: "伍" },
] as const;

export function AppShell({ pathname, children }: AppShellProps) {
  const { snapshot } = useSession();
  const [HeaderIndicator, setHeaderIndicator] = useState<ComponentType<{
    anchor: HTMLElement;
    activePath: string;
  }> | null>(null);
  const indicatorLoading = useRef(false);
  const labelRefs = useRef(new Map<string, HTMLSpanElement>());
  const activePrimary = primaryLinks.find(
    (item) => pathname === item.path || pathname.startsWith(item.path + "/"),
  );
  const indicatorAnchor =
    activePrimary && labelRefs.current.get(activePrimary.path);

  const requestHeaderIndicator = (event: MouseEvent<HTMLAnchorElement>) => {
    if (
      indicatorLoading.current ||
      HeaderIndicator ||
      event.defaultPrevented ||
      event.button !== 0 ||
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.altKey ||
      !window.matchMedia(
        "(width > 68rem) and (prefers-reduced-motion: no-preference)",
      ).matches
    )
      return;
    indicatorLoading.current = true;
    void import("./HeaderMotionIndicator")
      .then(({ HeaderMotionIndicator }) => {
        setHeaderIndicator(() => HeaderMotionIndicator);
      })
      .catch(() => {
        indicatorLoading.current = false;
      });
  };
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const headerRef = useRef<HTMLElement>(null);
  const menuButtonRef = useRef<HTMLButtonElement>(null);
  const restoreScrollRef = useRef(0);
  const restoreScrollOnCloseRef = useRef(true);
  const menuPathnameRef = useRef(pathname);
  const currentPathnameRef = useRef(pathname);
  currentPathnameRef.current = pathname;
  const isLogin = pathname === "/login";
  const accountLayout = snapshot.identity
    ? "authenticated"
    : snapshot.fault
      ? "fault"
      : snapshot.status === "restoring"
        ? "restoring"
        : "anonymous";

  useLayoutEffect(() => {
    if (menuPathnameRef.current === pathname) return;
    menuPathnameRef.current = pathname;
    if (!mobileMenuOpen) return;
    restoreScrollOnCloseRef.current = false;
    setMobileMenuOpen(false);
  }, [mobileMenuOpen, pathname]);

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
      if (event.key === "Escape") {
        setMobileMenuOpen(false);
        menuButtonRef.current?.focus({ preventScroll: true });
        return;
      }
      if (event.key !== "Tab") return;
      const focusable = Array.from(
        headerRef.current?.querySelectorAll<HTMLElement>(
          'a[href],button:not([disabled]),summary,[tabindex]:not([tabindex="-1"])',
        ) ?? [],
      ).filter((element) => element.getClientRects().length > 0);
      const first = focusable[0];
      const last = focusable.at(-1);
      if (!first || !last) return;
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus({ preventScroll: true });
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus({ preventScroll: true });
      }
    };
    const mobileViewport = window.matchMedia("(max-width: 68rem)");
    const closeOnDesktopResize = (event: MediaQueryListEvent) => {
      if (!event.matches) setMobileMenuOpen(false);
    };
    document.addEventListener("pointerdown", closeOnOutsidePointer);
    document.addEventListener("keydown", closeOnEscape);
    mobileViewport.addEventListener("change", closeOnDesktopResize);
    return () => {
      document.removeEventListener("pointerdown", closeOnOutsidePointer);
      document.removeEventListener("keydown", closeOnEscape);
      mobileViewport.removeEventListener("change", closeOnDesktopResize);
    };
  }, [mobileMenuOpen]);

  useLayoutEffect(() => {
    if (!mobileMenuOpen) return;
    const navigation = headerRef.current?.querySelector(".site-navigation");
    (
      navigation?.querySelector<HTMLElement>('[aria-current="page"]') ??
      navigation?.querySelector<HTMLElement>("a[href]")
    )?.focus({
      preventScroll: true,
    });
    if (!window.matchMedia("(max-width: 68rem)").matches) return;
    const body = document.body;
    const html = document.documentElement;
    const scrollY = restoreScrollRef.current;
    const previous = {
      bodyPosition: body.style.position,
      bodyTop: body.style.top,
      bodyInsetInline: body.style.insetInline,
      bodyWidth: body.style.width,
      bodyOverflow: body.style.overflow,
      htmlOverflow: html.style.overflow,
    };
    html.style.overflow = "hidden";
    body.style.position = "fixed";
    body.style.top = `${-scrollY}px`;
    body.style.insetInline = "0";
    body.style.width = "100%";
    body.style.overflow = "hidden";
    return () => {
      body.style.position = previous.bodyPosition;
      body.style.top = previous.bodyTop;
      body.style.insetInline = previous.bodyInsetInline;
      body.style.width = previous.bodyWidth;
      body.style.overflow = previous.bodyOverflow;
      html.style.overflow = previous.htmlOverflow;
      if (
        restoreScrollOnCloseRef.current &&
        currentPathnameRef.current === menuPathnameRef.current
      ) {
        window.scrollTo(0, restoreScrollRef.current);
      }
    };
  }, [mobileMenuOpen]);

  const closeMobileMenu = (targetPathname?: string) => {
    if (!mobileMenuOpen) return;
    if (targetPathname && targetPathname !== pathname) {
      restoreScrollOnCloseRef.current = false;
    }
    setMobileMenuOpen(false);
    menuButtonRef.current?.focus({ preventScroll: true });
  };

  const toggleMobileMenu = () => {
    if (mobileMenuOpen) {
      setMobileMenuOpen(false);
      return;
    }
    restoreScrollRef.current = window.scrollY;
    menuPathnameRef.current = pathname;
    currentPathnameRef.current = pathname;
    restoreScrollOnCloseRef.current = true;
    setMobileMenuOpen(true);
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
      >
        <div className="site-header__inner">
          <Link
            className="site-brand"
            aria-label="15班史记"
            to="/"
            onClick={() => closeMobileMenu("/")}
          >
            <span>
              <span className="site-brand__number">15</span>班史记
            </span>
          </Link>

          <nav
            id="site-navigation-list"
            className="site-navigation"
            aria-label="班史辅助导航"
            data-open={mobileMenuOpen}
          >
            {mobileMenuOpen && (
              <div className="site-navigation__index-label" aria-hidden="true">
                <span>{volumeIdentity.verticalTitle} · 卷目</span>
                <span lang="en">INDEX</span>
              </div>
            )}
            <ul className="site-navigation__list">
              {primaryLinks.map((item) => {
                const active =
                  pathname === item.path ||
                  pathname.startsWith(item.path + "/");
                return (
                  <li key={item.path}>
                    <Link
                      className={`site-navigation__link${active ? " is-active" : ""}`}
                      to={item.path}
                      aria-current={active ? "page" : undefined}
                      onClick={(event) => {
                        requestHeaderIndicator(event);
                        closeMobileMenu(item.path);
                      }}
                    >
                      <span
                        className="site-navigation__index-number"
                        aria-hidden="true"
                      >
                        {item.number}
                      </span>
                      <span
                        className="site-navigation__link-label"
                        ref={(element) => {
                          if (element)
                            labelRefs.current.set(item.path, element);
                          else labelRefs.current.delete(item.path);
                        }}
                      >
                        {item.label}
                      </span>
                      <ArrowUpRight
                        className="site-navigation__index-arrow"
                        aria-hidden="true"
                      />
                    </Link>
                  </li>
                );
              })}
            </ul>
            {HeaderIndicator && activePrimary && indicatorAnchor && (
              <HeaderIndicator
                anchor={indicatorAnchor}
                activePath={activePrimary.path}
              />
            )}
            {mobileMenuOpen && (
              <div
                className="site-navigation__index-signature"
                aria-hidden="true"
              >
                <span>{volumeIdentity.committee}</span>
                <span lang="en">CLASS XV · HISTORICAL ARCHIVES</span>
              </div>
            )}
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
              <Link
                className="site-login-link"
                to="/login"
                aria-current={isLogin ? "page" : undefined}
              >
                <UserRound aria-hidden="true" />
                <span>登录</span>
              </Link>
            )}
            <Button
              variant="unstyled"
              ref={menuButtonRef}
              className="site-menu-toggle"
              type="button"
              aria-label={mobileMenuOpen ? "关闭导航菜单" : "打开导航菜单"}
              aria-expanded={mobileMenuOpen}
              aria-controls="site-navigation-list"
              onClick={toggleMobileMenu}
            >
              {mobileMenuOpen ? (
                <X aria-hidden="true" />
              ) : (
                <Menu aria-hidden="true" />
              )}
            </Button>
          </div>
        </div>
      </header>

      <main
        id="main-content"
        className="main-content"
        tabIndex={-1}
        inert={mobileMenuOpen}
      >
        {children}
      </main>

      <SiteFooter inert={mobileMenuOpen} />
    </div>
  );
}
