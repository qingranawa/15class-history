import { Navigate, useLocation, useParams } from "react-router";
import { NotFoundPage } from "./not-found";

export function RecordLinkRoute() {
  const { recordId } = useParams<"recordId">();
  const { pathname, search, hash } = useLocation();
  if (
    !recordId ||
    !/^[1-9][0-9]*$/.test(recordId) ||
    !Number.isSafeInteger(Number(recordId)) ||
    pathname !== "/records/" + recordId
  ) {
    return <NotFoundPage />;
  }

  // Existing archive reader remains the only code path that fetches a record,
  // checks visibility, and renders variants. The URL parameter cannot select a
  // different auth scope or override the actual record through a query value.
  const query = new URLSearchParams(search);
  query.set("readingRecord", recordId);
  query.delete("readingId");
  query.delete("readingPerson");
  return <Navigate to={"/?" + query + hash} replace />;
}
