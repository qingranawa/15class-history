import { useNavigate } from "react-router";
import { useRouteNavigate } from "@/app/navigation";
import { useArchiveHistoryState } from "./records-navigation";
import { Dialog } from "@/components/ui/dialog";
import { EmptyState, ErrorState, LoadingState } from "@/components/ui/states";
import type { Chapter } from "./chapter-data";
import { linkedRecords, ReaderRecordLink, ReadingTimeline, type RecordMap } from "./ChapterCards";
import { currentResult, useArchiveCatalogue } from "./data";
import { calendarDateLabel, withoutRecordReader } from "./model";
import { RecordText } from "./RecordText";
import "./archive-reader.css";

function RelatedEntries({ item }: { item: Chapter }) {
  const query = useArchiveCatalogue();
  const catalogue = currentResult(query);
  if (query.isError) {
    return <ErrorState title="关联史事加载失败" onRetry={() => { void query.refetch(); }} />;
  }
  if (!catalogue) return <LoadingState label="正在加载关联史事" />;
  const rows = linkedRecords(item, new Map(catalogue.map((row) => [row.id, row])));
  if (!rows.length) return <p>暂无可访问的关联史事。</p>;
  const sequence = rows.map(({ id }) => id);
  return (
    <ul>
      {rows.map((row) => (
        <li key={row.id}>
          <ReaderRecordLink id={row.id} sequence={sequence}>
            {row.title}
          </ReaderRecordLink>
        </li>
      ))}
    </ul>
  );
}

function ChapterArticle({ item, records }: { item: Chapter; records: RecordMap }) {
  const date = item.kind === "committee" && calendarDateLabel(item.date);
  const entries = item.kind === "topic" ? linkedRecords(item, records) : [];
  return (
    <>
      <article className="archive-reader-article">
        <header>
          <h3>{item.title}</h3>
          {date && <p className="archive-date">{date}</p>}
        </header>
        <RecordText value={item.body} />
        {item.kind === "committee" && item.commentary && (
          <section className="archive-commentary" aria-label="史评">
            <RecordText value={item.commentary} />
          </section>
        )}
      </article>
      {item.kind === "committee" && item.notes && (
        <section className="archive-notes" aria-label="注释">
          <h4>注释</h4>
          <RecordText value={item.notes} />
        </section>
      )}
      {item.kind === "topic" ? (
        <section className="chapter-topic-items" aria-label="专题史事">
          <h4>专题史事</h4>
          {entries.length
            ? <ReadingTimeline cards={entries.map((target) => ({ target }))} />
            : <EmptyState title="暂无可阅读史事。" />}
        </section>
      ) : !!item.recordIds.length && (
        <section className="archive-relations" aria-label="关联史事">
          <h4>关联史事</h4>
          <RelatedEntries item={item} />
        </section>
      )}
    </>
  );
}

export function ChapterReader({ item, records }: { item: Chapter | undefined; records: RecordMap }) {
  const navigate = useRouteNavigate();
  const back = useNavigate();
  const { archiveSectionEntry: entry } = useArchiveHistoryState();

  function close() {
    if (entry) void back(-1);
    else void navigate({
      to: "/", replace: true, resetScroll: false,
      search: (previous) => {
        const next = withoutRecordReader(previous);
        delete next.reading;
        delete next.readingId;
        return next;
      },
    });
  }
  return (
    <Dialog
      presentation="reader" open title="班史阅读"
      onOpenChange={(open) => { if (!open) close(); }}
    >
      {item ? <ChapterArticle item={item} records={records} /> : <EmptyState title="栏目内容暂不可访问" />}
    </Dialog>
  );
}
