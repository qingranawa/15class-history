import {
  createRoute,
  lazyRouteComponent,
  notFound,
  redirect,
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

  if (legacyPath === "editorial.html" && !editorialEntryMode(location.pathname, location.searchStr)) {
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
  component: LegacyEntryPage,
});

export const historyLegacyEntryRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/history/$legacyPath",
  beforeLoad: validateLegacyEntry,
  component: LegacyEntryPage,
});
