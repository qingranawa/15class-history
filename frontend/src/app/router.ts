import { createBrowserRouter } from "react-router";
import { lazy } from "react";
import { appBrowserCredentials } from "../session/browser-credentials";
import { RootLayout, RouteErrorPage } from "../routes/__root";

const ArchiveHome = lazy(() =>
  import("@/features/records/ArchiveHome").then(({ ArchiveHome }) => ({
    default: ArchiveHome,
  })),
);
const NotFoundPage = lazy(() =>
  import("../routes/not-found").then(({ NotFoundPage }) => ({
    default: NotFoundPage,
  })),
);

const AccountRoute = lazy(() =>
  import("../routes/account").then(({ AccountRoute }) => ({
    default: AccountRoute,
  })),
);
const AdminRoute = lazy(() =>
  import("../routes/admin").then(({ AdminRoute }) => ({ default: AdminRoute })),
);
const PublicMcpInfoRoute = lazy(() =>
  import("@/features/account/PublicOAuthPage").then(
    ({ PublicMcpInfoPage }) => ({ default: PublicMcpInfoPage }),
  ),
);
const PublicOAuthRoute = lazy(() =>
  import("@/features/account/PublicOAuthPage").then(({ PublicOAuthPage }) => ({
    default: PublicOAuthPage,
  })),
);
const LoginRoute = lazy(() =>
  import("@/features/account/LoginPage").then(({ LoginPage }) => ({
    default: LoginPage,
  })),
);
const PrincipleRoute = lazy(() =>
  import("../routes/principle").then(({ PrincipleRoute }) => ({
    default: PrincipleRoute,
  })),
);
const EditorialRoute = lazy(() =>
  import("../routes/editorial").then(({ EditorialRoute }) => ({
    default: EditorialRoute,
  })),
);
const SubmitRoute = lazy(() =>
  import("../routes/editorial").then(({ SubmitRoute }) => ({
    default: SubmitRoute,
  })),
);
const InformationRoute = lazy(() =>
  import("../routes/information").then(({ InformationRoute }) => ({
    default: InformationRoute,
  })),
);

const RecordLinkRoute = lazy(() =>
  import("../routes/record-link").then(({ RecordLinkRoute }) => ({
    default: RecordLinkRoute,
  })),
);

export const router = createBrowserRouter([
  {
    id: "site",
    Component: RootLayout,
    ErrorBoundary: RouteErrorPage,
    children: [
      { index: true, Component: ArchiveHome },
      { path: "account", caseSensitive: true, Component: AccountRoute },
      { path: "admin", caseSensitive: true, Component: AdminRoute },
      { path: "login", caseSensitive: true, Component: LoginRoute },
      {
        path: "mcp-connect",
        caseSensitive: true,
        Component: PublicMcpInfoRoute,
      },
      {
        path: "authorize-agent",
        caseSensitive: true,
        Component: PublicOAuthRoute,
      },
      { path: "principle", caseSensitive: true, Component: PrincipleRoute },
      { path: "submit", caseSensitive: true, Component: SubmitRoute },
      { path: "editorial", caseSensitive: true, Component: EditorialRoute },
      { path: "guide", caseSensitive: true, Component: InformationRoute },
      { path: "contribute", caseSensitive: true, Component: InformationRoute },
      { path: "joinus", caseSensitive: true, Component: InformationRoute },
      {
        path: "records",
        caseSensitive: true,
        children: [{ path: ":recordId", Component: RecordLinkRoute }],
      },
      { path: "*", Component: NotFoundPage },
    ],
  },
]);

function syncRouteCredentials(location: typeof router.state.location) {
  appBrowserCredentials.setRoute(location.pathname, location.search);
}

// Subscribe before mounting RouterProvider; the credential scope and cache epoch
// change before the next route component can issue requests.
syncRouteCredentials(router.state.location);
router.subscribe(({ location }) => syncRouteCredentials(location));
