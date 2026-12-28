import { lazy } from "react";
import { useLocation } from "react-router";
import { lazyQuerySurface } from "@/api/lazy-query-surface";

const AccountPage = lazyQuerySurface(() =>
  import("@/features/account/AccountPage").then(
    ({ AccountPage }) => AccountPage,
  ),
);

const PublicOAuthPage = lazy(() =>
  import("@/features/account/PublicOAuthPage").then(({ PublicOAuthPage }) => ({
    default: PublicOAuthPage,
  })),
);
const McpConnectPage = lazy(() =>
  import("@/features/account/McpConnectPage").then(({ PublicMcpInfoPage }) => ({
    default: PublicMcpInfoPage,
  })),
);

// Distinct lazy pages retain public route isolation and keep the editorial
// registration page out of the consent and account bundles.
export function AccountRoute() {
  const { pathname } = useLocation();
  if (/^\/account\/*$/.test(pathname)) return <AccountPage />;
  return /^\/mcp-connect\/*$/.test(pathname) ? (
    <McpConnectPage />
  ) : (
    <PublicOAuthPage />
  );
}
