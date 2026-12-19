import { createRoute, lazyRouteComponent } from "@tanstack/react-router";
import { rootRoute } from "./__root";

export const principleRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/principle",
  component: lazyRouteComponent(
    () => import("@/features/principle/PrinciplePage"),
    "PrinciplePage",
  ),
});
