import { lazy } from "react";
import { useLocation } from "react-router";
import { NotFoundPage } from "./not-found";

const InformationPage = lazy(() =>
  import("@/features/information/InformationPage").then(
    ({ InformationPage }) => ({ default: InformationPage }),
  ),
);

export function InformationRoute() {
  const page = useLocation().pathname.slice(1);
  if (page !== "guide" && page !== "contribute" && page !== "joinus")
    return <NotFoundPage />;
  return <InformationPage page={page} />;
}
