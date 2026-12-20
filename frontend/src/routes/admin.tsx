import { createRoute, redirect } from "@tanstack/react-router";
import { rootRoute } from "./__root";
import { lazyQuerySurface } from "@/api/lazy-query-surface";

const AdminPage = lazyQuerySurface(() =>
  import("@/features/admin/AdminPage").then(({ AdminPage }) => AdminPage),
);
export const adminRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/admin",
  component: AdminPage,
  beforeLoad: ({ location }) => {
    if (location.pathname !== "/admin")
      throw redirect({
        href: "/admin" + location.searchStr + window.location.hash,
        replace: true,
      });
  },
});
