import { Link } from "react-router";
import { useArchiveHref } from "./records-navigation";
import { ApiError } from "@/api/client";
import { ErrorState, LoadingState } from "@/components/ui/states";
import { currentResult } from "./data";
import { useRecordRelations } from "./record-detail-data";
import { withoutRecordReader } from "./model";
import { Link2 } from "lucide-react";

export function RecordRelations({ id }: { id: number }) {
  const href = useArchiveHref();
  const query = useRecordRelations(id);
  const records = currentResult(query);
  if (query.isPending || query.isFetching) return <LoadingState label="正在读取相关史事" />;
  if (query.isError) {
    if (query.error instanceof ApiError && [401, 403, 404].includes(query.error.status)) return null;
    return (
      <ErrorState title="相关史事加载失败" onRetry={() => { void query.refetch(); }} />
    );
  }
  if (!records?.length) return null;
  const sequence = records.map(({ targetId }) => targetId);
  return (
    <section className="archive-relations" aria-label="相关史事">
      <h4>
        <Link2 size={16} aria-hidden="true" /> 相关史事
      </h4>
      <ul>
        {records.map(({ id: relationId, relation, targetId, title }) => (
          <li key={relationId}>
            <Link
              to={href((previous) => ({
                ...withoutRecordReader(previous),
                readingRecord: targetId,
              }))}
              preventScrollReset
              state={{
                archiveReaderEntry: targetId,
                archiveReaderNeighbors: { sequence },
              }}
            >
              <span>{relation} · </span>
              {title}
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
