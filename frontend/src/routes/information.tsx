import { lazy } from "react";
import { useLocation } from "react-router";
import { NotFoundPage } from "./not-found";

const InformationPage = lazy(() =>
  import("@/features/information/InformationPage").then(
    ({ InformationPage }) => ({ default: InformationPage }),
  ),
);

const RightsRoute = lazy(() =>
  import("./rights").then(({ RightsRoute }) => ({ default: RightsRoute })),
);

const Publications = lazy(
  () => import("@/features/publications/PublicationPage"),
);

const RecruitmentCenter = lazy(
  () => import("@/features/information/RecruitmentCenter"),
);

const GuidePage = lazy(() => import("@/features/information/GuidePage"));

export function InformationRoute() {
  const page = useLocation().pathname.replace(/\/+$/, "").slice(1);
  if (page === "rights" || page.startsWith("rights/")) return <RightsRoute />;
  if (page === "announcements" || page.startsWith("announcements/"))
    return <Publications />;
  if (page === "joinus/apply" || page.startsWith("joinus/apply/"))
    return <RecruitmentCenter />;
  if (page === "guide") return <GuidePage />;
  if (page !== "contribute" && page !== "joinus") return <NotFoundPage />;
  return <InformationPage page={page} />;
}
