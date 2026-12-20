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

  if (
    legacyPath === "disclaimer.html" &&
    (location.pathname === "/disclaimer.html" ||
      location.pathname === "/history/disclaimer.html")
  ) {
    throw redirect({ href: "/principle", replace: true, statusCode: 301 });
  }

  if (legacyPath === "admin.html") {
    if (!isLegacyPagePath(location.pathname, legacyPath)) throw notFound();
    const query = new URLSearchParams(location.searchStr);
    if (query.get("tab") === "relations") {
      query.set("tab", "drafts");
      query.delete("action");
    }
    const searchString = query.toString();
    throw redirect({
      href: `/admin${searchString ? `?${searchString}` : ""}${window.location.hash}`,
      replace: true,
    });
  }

  if ((legacyPath === "admin.html" || legacyPath === "editorial.html") && search.tab === "relations") {
    const query = new URLSearchParams(location.searchStr);
    query.set("tab", "drafts");
    query.delete("action");
    throw redirect({
      href: `${location.pathname}?${query}${window.location.hash}`,
      replace: true,
    });
  }

  if (legacyPath === "login.html") {
    throw redirect({
      href: `/login${location.searchStr}${window.location.hash}`,
      replace: true,
    });
  }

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
  component: LegacyEntryPage,
});

export const historyLegacyEntryRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/history/$legacyPath",
  beforeLoad: validateLegacyEntry,
  component: LegacyEntryPage,
});
