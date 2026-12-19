import { useMemo } from "react";
import { Link } from "@tanstack/react-router";
import { EmptyState, ErrorState, Skeleton } from "@/components/ui/states";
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
  if (loading) return (
    <div className="archive-listing-skeleton" role="status" aria-label="正在加载史事" aria-busy="true">
      {Array.from({ length: 3 }, (_, index) => (
        <article className="archive-listing-skeleton__card" key={index}>
          <Skeleton className="archive-listing-skeleton__date" />
          <Skeleton className="archive-listing-skeleton__title" />
          <Skeleton className="archive-listing-skeleton__line" />
        </article>
      ))}
    </div>
  );
  if (error) return <ErrorState variant="editorial" title="史事加载失败" onRetry={retry} />;
  if (!records.length) {
    const filtered = state.view === "grade";
    return (
      <EmptyState
        variant="editorial"
        eyebrow={filtered ? `${state.grade}正史 · 筛选结果` : `${state.label} · 卷帙待续`}
        title={filtered ? "当前筛选条件下暂无史事" : "此卷尚无记载"}
        description={filtered ? "调整学期或排序条件后再试。" : "本卷暂无可供阅读的史事。"}
        {...(!filtered && { note: "未载之事，亦待执笔。" })}
        action={filtered ? null : <>
          {state.view !== "zhengshi" && <Link to="/" search={{ view: "zhengshi" }}>浏览正史</Link>}
          <a href="/submit.html">提交草稿</a>
        </>}
      />
    );
  }
  return <ArchiveTimeline records={records} grid={grid} />;
}
