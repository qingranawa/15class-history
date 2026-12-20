import { Link } from "@tanstack/react-router";
import { useLayoutEffect, useRef } from "react";
import type { ArchiveRecord } from "./data";
import { calendarDateLabel, previewText, withoutRecordReader } from "./model";
import { CalendarDays } from "lucide-react";

export function ArchiveTimeline({ records, grid }: { records: ArchiveRecord[]; grid: boolean }) {
  const list = useRef<HTMLUListElement>(null);
  useLayoutEffect(() => {
    const previews = list.current?.querySelectorAll<HTMLElement>(".archive-preview > span");
    if (!previews?.length) return;
    const update = (span: Element) => {
      const viewport = span.parentElement;
      if (!viewport) return;
      viewport.classList.toggle("is-overflowing", span.scrollHeight > viewport.clientHeight + 1);
    };
    const observer = typeof ResizeObserver === "undefined" ? undefined
      : new ResizeObserver((entries) => entries.forEach(({ target }) => update(target)));
    previews.forEach((preview) => {
      update(preview);
      observer?.observe(preview);
    });
    return () => observer?.disconnect();
  }, [records, grid]);

  return (
    <ul
      ref={list}
      aria-label={grid ? "史事双排" : "史事时间轴"}
      className={
        grid ? "archive-records archive-records--grid" : "archive-records"
      }
    >
      {records.map((record, index) => {
        const date = calendarDateLabel(record.date ?? "");
        const previousId = records[index - 1]?.id;
        const nextId = records[index + 1]?.id;
        return (
          <li key={record.id} className="archive-record">
            <Link
              className="archive-record-link"
              to="/"
              preload={false}
              resetScroll={false}
              aria-label={`${record.title}：阅读全文`}
              search={(previous) => ({
                ...withoutRecordReader(previous),
                readingRecord: record.id,
              })}
              state={{
                archiveReaderEntry: record.id,
                archiveReaderNeighbors: {
                  sequence: records.map(({ id }) => id),
                  ...(previousId ? { previousId } : {}),
                  ...(nextId ? { nextId } : {}),
                },
              }}
            >
              {date && (
                <span className="archive-date">
                  <CalendarDays size={14} aria-hidden="true" /> {date}
                </span>
              )}
              <h2>{record.title}</h2>
              {record.content && (
                <p className="archive-preview">
                  <span>{previewText(record.content)}</span>
                </p>
              )}
              {record.honorific && (
                <p className="archive-commentary">{record.honorific}</p>
              )}
              <span className="archive-more">阅读全文 →</span>
            </Link>
          </li>
        );
      })}
    </ul>
  );
}
