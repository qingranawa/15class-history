import { lazy } from "react";
import { useLocation } from "react-router";
import { NotFoundPage } from "./not-found";

const InformationPage = lazy(() =>
  import("@/features/information/InformationPage").then(
    ({ InformationPage }) => ({ default: InformationPage }),
  ),
);

const GuidePage = lazy(() => import("@/features/information/GuidePage"));

export function InformationRoute() {
  const page = useLocation().pathname.replace(/\/+$/, "").slice(1);
  if (page === "guide") return <GuidePage />;
  if (page !== "contribute" && page !== "joinus") return <NotFoundPage />;
  return <InformationPage page={page} />;
}
