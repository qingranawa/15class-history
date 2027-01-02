import { useEffect } from "react";
import { useLocation } from "react-router";
import { lazyQuerySurface } from "@/api/lazy-query-surface";
import { editorialEntryMode } from "@/app/legacy-routing";
import { NotFoundPage } from "./not-found";

const SubmitPage = lazyQuerySurface(() =>
  import("@/features/editorial/PublicSubmissionEntry").then(
    ({ SubmitRoute: Page }) => Page,
  ),
);
const EditorialPage = lazyQuerySurface(() =>
  import("@/features/editorial/PublicEditorialEntry").then(
    ({ EditorialEntry }) => EditorialEntry,
  ),
);

export function SubmitRoute() {
  useEffect(() => {
    document.title = "提交草稿 · 15班史记";
  }, []);
  return <SubmitPage />;
}

export function EditorialRoute() {
  const { pathname, search } = useLocation();
  const admitted =
    pathname === "/editorial" && editorialEntryMode(pathname, search) !== null;
  useEffect(() => {
    if (admitted) document.title = "编纂工作台 · 15班史记";
  }, [admitted]);
  return admitted ? <EditorialPage /> : <NotFoundPage />;
}
