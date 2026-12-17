import { createRoute } from "@tanstack/react-router";
import { lazyQuerySurface } from "@/api/lazy-query-surface";
import { rootRoute } from "./__root";

const AccountPage = lazyQuerySurface(() =>
  import("@/features/account/AccountPage").then(
    ({ AccountPage }) => AccountPage,
  ),
);

export const accountRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/account",
  component: AccountPage,
});
