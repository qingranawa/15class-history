import { createRouter } from "@tanstack/react-router";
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

declare module "@tanstack/react-router" {
  interface Register {
    router: typeof router;
  }
}
