import { Link } from "react-router";
import { useArchiveHref } from "./records-navigation";
import { useLayoutEffect, useRef } from "react";
import type { ArchiveRecord } from "./data";
import { withoutRecordReader } from "./model";
import {
  ArchiveTimelineContent,
  ArchiveTimelineItem,
  markArchivePreview,
} from "./ArchiveTimelineCard";

const CARD_GAP = 24;
const NODE_CLEARANCE = 14;

/** 按实际卡片高度将史事放入较短列，并保持每篇史事独有的日期节点。 */
export function ArchiveTimeline({
  records,
  grid,
}: {
  records: ArchiveRecord[];
  grid: boolean;
}) {
  const href = useArchiveHref();
  const list = useRef<HTMLUListElement>(null);

  useLayoutEffect(() => {
    const element = list.current;
    if (!element) return;
    let frame = 0;
    const measure = () => {
      const cards = element.children as HTMLCollectionOf<HTMLElement>;
      const effectiveGrid = grid && window.innerWidth > 767;
      element.classList.toggle("archive-records--masonry", effectiveGrid);
      const heights: [number, number] = [0, effectiveGrid ? CARD_GAP : 0];
      let previousNode = -NODE_CLEARANCE;
      for (const item of cards) {
        const card = item.children[1] as HTMLElement;
        markArchivePreview(card);
        const height = card.getBoundingClientRect().height;
        const column: 0 | 1 = effectiveGrid && heights[0] > heights[1] ? 1 : 0;
        let top = heights[column];
        if (top - previousNode < NODE_CLEARANCE)
          top = previousNode + NODE_CLEARANCE;
        previousNode = top;
        item.dataset.column = String(column);
        item.style.top = `${top}px`;
        heights[column] = top + height + CARD_GAP;
      }
      element.style.minHeight = `${Math.max(...heights) - (cards.length ? CARD_GAP : 0)}px`;
    };
    const schedule = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(measure);
    };
    measure();
    if (typeof ResizeObserver === "undefined") {
      window.addEventListener("resize", schedule);
      return () => {
        window.removeEventListener("resize", schedule);
        cancelAnimationFrame(frame);
      };
    }
    const observer = new ResizeObserver(schedule);
    element
      .querySelectorAll<HTMLElement>(".archive-record-link")
      .forEach((target) => observer.observe(target));
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
    };
  }, [records, grid]);

  const sequence = records.map(({ id }) => id);

  return (
    <ul ref={list} aria-label="史事时间轴" className="archive-records">
      {records.map((record, index) => {
        const previousId = records[index - 1]?.id;
        const nextId = records[index + 1]?.id;
        return (
          <ArchiveTimelineItem key={record.id} measured>
            <Link
              className="archive-record-link"
              to={href((previous) => ({
                ...withoutRecordReader(previous),
                readingRecord: record.id,
              }))}
              preventScrollReset
              aria-label={`${record.title}：阅读全文`}
              state={{
                archiveReaderEntry: record.id,
                archiveReaderNeighbors: {
                  sequence,
                  ...(previousId ? { previousId } : {}),
                  ...(nextId ? { nextId } : {}),
                },
              }}
            >
              <ArchiveTimelineContent
                date={record.date}
                title={record.title}
                preview={record.content || undefined}
                commentary={record.honorific}
              />
            </Link>
          </ArchiveTimelineItem>
        );
      })}
    </ul>
  );
}
