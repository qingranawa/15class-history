import { useCallback, useContext, useMemo } from "react";
import {
  parsePath,
  UNSAFE_DataRouterContext,
  useLocation,
  useNavigate,
} from "react-router";
import type { LegacySearch } from "./legacy-routing";
import { createRouteSearch, parseRouteSearch } from "./route-search";

export { createRouteSearch } from "./route-search";

export function useRouteSearch(): LegacySearch {
  const { search } = useLocation();
  return useMemo(() => parseRouteSearch(search), [search]);
}

type SearchUpdate =
  LegacySearch | ((previous: LegacySearch) => LegacySearch) | true;
type StateUpdate = object | ((previous: unknown) => unknown) | true | null;

interface RouteNavigateOptions {
  to?: string;
  search?: SearchUpdate;
  state?: StateUpdate;
  hash?: string;
  replace?: boolean;
  resetScroll?: boolean;
}

/** Keeps legacy bookmark query/state semantics on top of React Router navigation. */
export function useRouteNavigate() {
  const navigate = useNavigate();
  const renderedLocation = useLocation();
  const router = useContext(UNSAFE_DataRouterContext)?.router;

  return useCallback(
    async (options: RouteNavigateOptions = {}) => {
      // A same-page navigation can commit before React renders the new URL.
      // Compose a second control action with the committed query, not stale props.
      const target = options.to === undefined ? {} : parsePath(options.to);
      const routerState = router?.state;
      const latest = routerState?.location;
      const committed =
        latest?.pathname === renderedLocation.pathname
          ? latest
          : renderedLocation;
      const pending = routerState?.navigation.location;
      // A loading query update can also carry unrendered values. Only compose
      // with it within the same destination; never inherit another route's state.
      const { pathname, search, state } =
        pending?.pathname === committed.pathname &&
        committed === latest &&
        (target.pathname ?? committed.pathname) === committed.pathname
          ? pending
          : committed;
      const nextSearch =
        options.search === true
          ? search
          : options.search === undefined
            ? target.search
            : createRouteSearch(
                typeof options.search === "function"
                  ? options.search(parseRouteSearch(search))
                  : options.search,
              );
      const nextState =
        typeof options.state === "function"
          ? options.state(state)
          : options.state === true
            ? state
            : options.state;
      const hash =
        options.hash && !options.hash.startsWith("#")
          ? "#" + options.hash
          : options.hash;
      await navigate(
        {
          pathname: target.pathname ?? pathname,
          search: nextSearch ?? "",
          hash: hash ?? target.hash ?? "",
        },
        {
          replace: options.replace ?? false,
          preventScrollReset: options.resetScroll === false,
          state: nextState,
        },
      );
    },
    [navigate, renderedLocation, router],
  );
}
