import { createRouter } from "@tanstack/react-router";
import { appBrowserCredentials } from "../session/browser-credentials";
import { rootRoute } from "../routes/__root";
import { indexRoute } from "../routes/index";
import {
  historyLegacyEntryRoute,
  legacyEntryRoute,
} from "../routes/legacy-entry";

const routeTree = rootRoute.addChildren([
  indexRoute,
  legacyEntryRoute,
  historyLegacyEntryRoute,
]);

export const router = createRouter({
  routeTree,
  defaultPreload: "intent",
});

// Covers links, redirects and back/forward before the next route loads.
router.subscribe("onBeforeLoad", ({ toLocation }) => {
  appBrowserCredentials.setRoute(toLocation.pathname, toLocation.searchStr);
});

declare module "@tanstack/react-router" {
  interface Register {
    router: typeof router;
  }
}
