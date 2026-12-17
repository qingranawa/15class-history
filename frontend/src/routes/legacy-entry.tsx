import { Suspense } from "react";
import {
  createRoute,
  lazyRouteComponent,
  notFound,
  redirect,
  useParams,
} from "@tanstack/react-router";
import { rootRoute } from "./__root";
import {
  getLegacyPage,
  editorialEntryMode,
  isLegacyPagePath,
} from "@/app/legacy-routing";

const LegacyEntryPage = lazyRouteComponent(
  () => import("@/components/shared/LegacyEntryPage"),
  "LegacyEntryPage",
);

const LoginPage = lazyRouteComponent(
  () => import("@/features/account/LoginPage"),
  "LoginPage",
);

function LegacyDestination() {
  const { legacyPath } = useParams({ strict: false }) as { legacyPath?: string };
  if (legacyPath !== "login.html") return <LegacyEntryPage />;
  return (
    <Suspense fallback={
      <p className="migration-notice" role="status" aria-busy="true">正在加载账户页面</p>
    }>
      <LoginPage />
    </Suspense>
  );
}

function validateLegacyEntry({
  params,
  search,
  location,
}: {
  params: { legacyPath: string };
  search: Record<string, unknown>;
  location: { pathname: string; searchStr: string };
}) {
  const { legacyPath } = params;

  if (legacyPath === "account.html") {
    if (
      location.pathname !== "/account.html" &&
      location.pathname !== "/history/account.html"
    )
      throw notFound();
    // The target is fixed, so preserving query and fragment cannot redirect
    // outside the application.
    throw redirect({
      href: `/account${window.location.search}${window.location.hash}`,
      replace: true,
    });
  }

  if (legacyPath === "index.html") {
    throw redirect({
      to: "/",
      search: () => search,
      replace: true,
    });
  }

  const page = getLegacyPage(legacyPath);
  if (!page) throw notFound();

  if (legacyPath === "admin.html" || legacyPath === "editorial.html") {
    if (!isLegacyPagePath(location.pathname, legacyPath)) throw notFound();
  }

  if (
    legacyPath === "editorial.html" &&
    !editorialEntryMode(location.pathname, location.searchStr)
  ) {
    throw redirect({
      to: "/",
      search: () => ({}),
      replace: true,
    });
  }
}

export const legacyEntryRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/$legacyPath",
  beforeLoad: validateLegacyEntry,
  component: LegacyDestination,
});

export const historyLegacyEntryRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/history/$legacyPath",
  beforeLoad: validateLegacyEntry,
  component: LegacyDestination,
});
