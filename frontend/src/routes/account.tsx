import { lazy } from "react";
import { useLocation } from "react-router";
import { lazyQuerySurface } from "@/api/lazy-query-surface";

const AccountPage = lazyQuerySurface(() =>
  import("@/features/account/AccountPage").then(
    ({ AccountPage }) => AccountPage,
  ),
);

const PublicMcpRoute = lazy(() =>
  import("@/features/account/PublicOAuthPage").then(({ PublicMcpRoute }) => ({
    default: PublicMcpRoute,
  })),
);

// Keep the public OAuth routes in this lazy route family rather than
// duplicating their preload dependencies in the initial site entry.
export function AccountRoute() {
  const { pathname } = useLocation();
  return /^\/account\/*$/.test(pathname) ? <AccountPage /> : <PublicMcpRoute />;
}
