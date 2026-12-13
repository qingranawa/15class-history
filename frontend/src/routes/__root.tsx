import { useQueryClient } from "@tanstack/react-query";
import {
  createRootRoute,
  Outlet,
  useRouterState,
} from "@tanstack/react-router";

function RootLayout() {
  useQueryClient();
  const pathname = useRouterState({
    select: (state) => state.location.pathname,
  });

  return (
    <main id="app-root" data-route-path={pathname} aria-label="班史应用">
      <Outlet />
    </main>
  );
}

export const rootRoute = createRootRoute({ component: RootLayout });
