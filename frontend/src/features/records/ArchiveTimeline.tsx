import { Link } from "@tanstack/react-router";
import { useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import type { CSSProperties } from "react";
import type { ArchiveRecord } from "./data";
import { calendarDateLabel, previewText, withoutRecordReader } from "./model";

type CardPosition = [0 | 1, number];
const CARD_GAP = 24;
const NODE_CLEARANCE = 14;

/** 使用真实卡片高度逐张放入当前较短的列，并将时间轴节点锚定到卡片日期。 */
export function ArchiveTimeline({ records, grid }: { records: ArchiveRecord[]; grid: boolean }) {
  const list = useRef<HTMLUListElement>(null);
  const [positions, setPositions] = useState<CardPosition[]>([]);
  const mobile = useSyncExternalStore(
    (change) => {
      window.addEventListener("resize", change);
      return () => window.removeEventListener("resize", change);
    },
    () => window.innerWidth <= 767,
    () => false,
  );
  const effectiveGrid = grid && !mobile;

  useLayoutEffect(() => {
    const element = list.current;
    if (!element) return;
    let frame = 0;
    const measure = () => {
      const cards = Array.from(element.children) as HTMLElement[];
      const heights: [number, number] = [0, effectiveGrid ? CARD_GAP : 0];
      const occupiedNodes: number[] = [];
      const next = cards.map((item): CardPosition => {
        const card = item.querySelector<HTMLElement>(".archive-record-link");
        const preview = item.querySelector<HTMLElement>(".archive-preview");
        const height =
          card?.getBoundingClientRect().height ??
          item.getBoundingClientRect().height;
        const column: 0 | 1 = effectiveGrid
          ? heights[0] <= heights[1]
            ? 0
            : 1
          : 0;
        let top = effectiveGrid ? heights[column] : heights[0];
        while (
          occupiedNodes.some((other) => Math.abs(other - top) < NODE_CLEARANCE)
        )
          top += NODE_CLEARANCE;
        occupiedNodes.push(top);
        if (preview)
          preview.classList.toggle(
            "is-overflowing",
            preview.scrollHeight > preview.clientHeight + 1,
          );
        heights[column] = top + height + CARD_GAP;
        return [column, top];
      });
      const height = Math.max(0, ...heights) - (next.length ? CARD_GAP : 0);
      element.style.setProperty("--archive-list-height", `${height}px`);
      setPositions(next);
    };
    const schedule = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(measure);
    };
    measure();
    const observer = new ResizeObserver(schedule);
    observer.observe(element);
    for (const card of Array.from(
      element.querySelectorAll<HTMLElement>(".archive-record-link"),
    ))
      observer.observe(card);
    for (const preview of Array.from(
      element.querySelectorAll<HTMLElement>(".archive-preview"),
    ))
      observer.observe(preview);
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
    };
  }, [records, effectiveGrid]);

  return (
    <ul
      ref={list}
      aria-label={effectiveGrid ? "史事双列瀑布流" : "史事时间轴"}
      className={`archive-records${effectiveGrid ? " archive-records--masonry" : ""}`}
    >
      {records.map((record, index) => {
        const date = calendarDateLabel(record.date ?? "");
        const position = positions[index];
        const column = position?.[0] ?? 0;
        const style: CSSProperties = {
          top: position?.[1] ?? 0,
        };
        return (
          <li
            key={record.id}
            className="archive-record"
            data-column={column}
            style={style}
          >
            <span className="archive-timeline-node" aria-hidden="true" />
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
              state={{ archiveReaderEntry: record.id }}
            >
              <span className="archive-date">{date ?? "日期未录"}</span>
              <h2>{record.title}</h2>
              {record.content && (
                <p className="archive-preview">{previewText(record.content)}</p>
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
