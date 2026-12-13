import {
  createRoute,
  lazyRouteComponent,
  notFound,
  redirect,
} from "@tanstack/react-router";
import { rootRoute } from "./__root";
import {
  getLegacyPage,
  isAllowedEditorialEntry,
  type LegacySearch,
} from "@/app/legacy-routing";

const LegacyEntryPage = lazyRouteComponent(
  () => import("@/components/shared/LegacyEntryPage"),
  "LegacyEntryPage",
);

function validateLegacyEntry({
  params,
  search,
}: {
  params: { legacyPath: string };
  search: Record<string, unknown>;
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

  if (
    page.title === "编纂工作台" &&
    !isAllowedEditorialEntry(search as LegacySearch)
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
  component: LegacyEntryPage,
});

export const historyLegacyEntryRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/history/$legacyPath",
  beforeLoad: validateLegacyEntry,
  component: LegacyEntryPage,
});
