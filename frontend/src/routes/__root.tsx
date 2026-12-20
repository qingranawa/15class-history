import {
  createRootRoute,
  lazyRouteComponent,
  Outlet,
  useRouterState,
} from "@tanstack/react-router";
import { lazy, Suspense } from "react";
import { AppShell } from "@/components/shared/AppShell";

const DevUiPreview = import.meta.env.DEV
  ? lazy(() => import("@/components/ui/preview").then(({ UiPreview }) => ({ default: UiPreview })))
  : null;

const NotFoundPage = lazyRouteComponent(
  () => import("./not-found"),
  "NotFoundPage",
);

function RootLayout() {
  const { pathname, search } = useRouterState({
    select: (state) => state.location,
  });

  if (import.meta.env.DEV && pathname === "/__ui-preview" && DevUiPreview) {
    return <Suspense fallback={null}><DevUiPreview /></Suspense>;
  }

  if (pathname === "/login" || pathname === "/admin") {
    return <div id="app-root" data-route-path={pathname}><Outlet /></div>;
  }

  return (
    <div id="app-root" data-route-path={pathname}>
      <AppShell pathname={pathname} search={search}>
        <Outlet key={pathname} />
      </AppShell>
    </div>
  );
}

export const rootRoute = createRootRoute({
  validateSearch: (search: Record<string, unknown>) => search,
  component: RootLayout,
  notFoundComponent: NotFoundPage,
});
