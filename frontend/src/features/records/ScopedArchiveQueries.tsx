import { useQuery } from "@tanstack/react-query";
import { commemorationList } from "./archive-contracts";
import { ArchiveRecordListing } from "./ArchiveRecordListing";
import { CommemorationBanner } from "./CommemorationBanner";
import { currentResult, useArchiveView, useReadSession } from "./data";
import type { getArchiveView } from "./model";

export function ScopedCommemoration() {
  const session = useReadSession();
  const query = useQuery({
    queryKey: [...session.key, "commemoration", "today"],
    enabled: session.ready,
    networkMode: "always",
    gcTime: 0,
    queryFn: async ({ signal }) => {
      const rows = await session.scopedRequest("/api/commemorations/today", commemorationList, { signal });
      return rows.find((row) => row.enabled && row.access_level <= session.level) ?? null;
    },
  });
  return <CommemorationBanner item={currentResult(query)} />;
}

export function ScopedArchiveListing({ state }: { state: ReturnType<typeof getArchiveView> }) {
  const query = useArchiveView(state.type, state.view === "latest" ? "date" : state.sort);
  const data = currentResult(query);
  return (
    <ArchiveRecordListing
      state={state}
      loading={!data && (query.isPending || query.isFetching)}
      error={!data && query.isError}
      refreshError={!!data && query.isError}
      retry={() => {
        void query.refetch();
      }}
      data={data}
    />
  );
}
