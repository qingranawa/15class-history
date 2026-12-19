import { createRouter } from "@tanstack/react-router";
import { appBrowserCredentials } from "../session/browser-credentials";
import { rootRoute } from "../routes/__root";
import { indexRoute } from "../routes/index";
import { adminRoute } from "../routes/admin";
import { accountRoute } from "../routes/account";
import { loginRoute } from "../routes/login";
import { principleRoute } from "../routes/principle";
import {
  historyLegacyEntryRoute,
  legacyEntryRoute,
} from "../routes/legacy-entry";

const routeTree = rootRoute.addChildren([
  indexRoute,
  accountRoute,
  adminRoute,
  loginRoute,
  principleRoute,
  legacyEntryRoute,
  historyLegacyEntryRoute,
]);

export const router = createRouter({
  routeTree,
  defaultPreload: "intent",
});

router.subscribe("onBeforeLoad", ({ toLocation }) => {
  appBrowserCredentials.setRoute(toLocation.pathname, toLocation.searchStr);
});

declare module "@tanstack/react-router" {
  interface Register {
    router: typeof router;
  }
}
