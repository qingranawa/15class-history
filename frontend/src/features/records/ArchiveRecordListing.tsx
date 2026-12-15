import { useMemo } from "react";
import { EmptyState, ErrorState, LoadingState } from "@/components/ui/states";
import { ArchiveTimeline } from "./ArchiveTimeline";
import type { ArchiveRecord } from "./data";
import type { ArchivePerson } from "./archive-people-data";
import type { getArchiveView } from "./model";
import { orderRecords } from "./order-records";

type Listing = { records: ArchiveRecord[]; characters: ArchivePerson[] };

export function ArchiveRecordListing({ state, loading, error, retry, data }: {
  state: ReturnType<typeof getArchiveView>;
  loading: boolean;
  error: boolean;
  retry: () => void;
  data: Listing | undefined;
}) {
  const { grade, view, sort, descending, grid } = state;
  const records = useMemo(() => data ? orderRecords(data.records, data.characters, { grade, view, sort, descending }) : [],
    [data, grade, view, sort, descending]);
  if (loading) return <LoadingState label="正在加载史事" />;
  if (error) return <ErrorState title="史事加载失败" onRetry={retry} />;
  if (!records.length) return <EmptyState title="暂无史事记录" />;
  return <ArchiveTimeline records={records} grid={grid} />;
}
