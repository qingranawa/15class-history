import {
  Link,
  Navigate,
  Outlet,
  ScrollRestoration,
  useLocation,
  useRouteError,
} from "react-router";
import { lazy, Suspense } from "react";
import { LoadingState } from "@/components/ui/loading-state";
import { getAppRouteRedirect } from "@/app/legacy-routing";

// Login and the administration surface have their own chrome. Only load
// the public shell on routes which actually render its navigation and footer.
const AppShell = lazy(() =>
  import("@/components/shared/AppShell").then(({ AppShell }) => ({
    default: AppShell,
  })),
);

const DevUiPreview = import.meta.env.DEV
  ? lazy(() => import("@/components/ui/preview").then(({ UiPreview }) => ({ default: UiPreview })))
  : null;

export function RootLayout() {
  const { pathname, search, hash } = useLocation();
  const redirectTo = getAppRouteRedirect(pathname, search, hash);
  if (redirectTo) return <Navigate to={redirectTo} replace />;

  if (import.meta.env.DEV && pathname === "/__ui-preview" && DevUiPreview) {
    return <Suspense fallback={null}><DevUiPreview /></Suspense>;
  }

  const pageLoading =
    pathname === "/" ? (
      // Keep the functional footer outside the initial viewport while the archive
      // cover and catalogue code arrive; do not resize any rendered archive page.
      <div style={{ minBlockSize: "100vh" }}>
        <LoadingState label="正在加载班史页面" />
      </div>
    ) : (
      <LoadingState label="正在加载班史页面" />
    );
  const outlet = (
    <Suspense fallback={pageLoading}>
      <Outlet key={pathname} />
    </Suspense>
  );

  return (
    <div id="app-root" data-route-path={pathname}>
      {pathname === "/login" ||
      pathname === "/admin" ||
      pathname === "/authorize-agent" ? (
        outlet
      ) : (
        <Suspense fallback={<LoadingState label="正在加载班史页面" />}>
          <AppShell pathname={pathname}>{outlet}</AppShell>
        </Suspense>
      )}
      <ScrollRestoration />
    </div>
  );
}

export function RouteErrorPage() {
  // Keep route exceptions (which may contain server data) out of the rendered page.
  const error = useRouteError();
  return (
    <section
      className="content-panel"
      aria-labelledby="route-error-title"
      role="alert"
    >
      <h1 id="route-error-title">暂时无法加载页面</h1>
      <p>
        {error instanceof Error
          ? "请重新载入，或先返回首页。"
          : "请从首页重新进入。"}
      </p>
      <Link className="text-link" to="/">
        返回班史首页
      </Link>
    </section>
  );
}
