import { useLocation } from "react-router";
import { createRouteSearch, useRouteSearch } from "@/app/navigation";
import type { LegacySearch } from "@/app/legacy-routing";

interface ArchiveHistoryState {
  archiveReaderEntry?: number;
  archiveReaderNeighbors?: {
    previousId?: number;
    nextId?: number;
    sequence?: number[];
  };
  archiveSectionEntry?: string;
  archivePersonEntry?: number;
}

export const ALL_RECORDS_HREF = "/" + createRouteSearch({ view: "zhengshi" });

export function useArchiveHref() {
  const previous = useRouteSearch();
  return (update: (search: LegacySearch) => LegacySearch) =>
    "/" + createRouteSearch(update(previous));
}

export function useArchiveHistoryState() {
  return (useLocation().state as ArchiveHistoryState | null) ?? {};
}
