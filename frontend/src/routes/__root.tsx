import {
  createRootRoute,
  lazyRouteComponent,
  Outlet,
  useRouterState,
} from "@tanstack/react-router";
import { AppShell } from "@/components/shared/AppShell";

const NotFoundPage = lazyRouteComponent(
  () => import("./not-found"),
  "NotFoundPage",
);

function RootLayout() {
  const { pathname, search } = useRouterState({
    select: (state) => state.location,
  });

  return (
    <div id="app-root" data-route-path={pathname}>
      <AppShell pathname={pathname} search={search}>
        <Outlet />
      </AppShell>
    </div>
  );
}

export const rootRoute = createRootRoute({
  validateSearch: (search: Record<string, unknown>) => search,
  component: RootLayout,
  notFoundComponent: NotFoundPage,
});
