import type { ReactNode } from "react";
import { CalendarDays } from "lucide-react";
import { calendarDateLabel, previewText } from "./model";

/** Both reading lists share the date node and card chrome. Only masonry supplies a measured column. */
export function ArchiveTimelineItem({
  measured,
  children,
}: {
  measured?: boolean;
  children: ReactNode;
}) {
  return (
    <li className="archive-record" data-column={measured ? "0" : undefined}>
      <span className="archive-timeline-node" aria-hidden="true" />
      {children}
    </li>
  );
}

/** Keep the original record-card hierarchy and visual treatment across sections. */
export function ArchiveTimelineContent({
  date,
  title,
  chapter,
  source,
  preview,
  commentary,
  action = "阅读全文",
}: {
  date?: string | null | undefined;
  title: string;
  chapter?: boolean;
  source?: string | undefined;
  preview?: string | null | undefined;
  commentary?: string | null | undefined;
  action?: string;
}) {
  const Heading = chapter ? "h3" : "h2";
  return (
    <>
      <span className="archive-date">
        <CalendarDays aria-hidden="true" />
        {calendarDateLabel(date ?? "") ?? "日期未录"}
      </span>
      {source && <span className="chapter-source">来源：{source}</span>}
      <Heading className="archive-card-title">{title}</Heading>
      {preview != null && (
        <p className="archive-preview">
          <span>{previewText(preview)}</span>
        </p>
      )}
      {commentary && <p className="archive-commentary">{commentary}</p>}
      <span className="archive-more">{action} →</span>
    </>
  );
}

export function markArchivePreview(card: HTMLElement) {
  const preview = card.querySelector<HTMLElement>(".archive-preview");
  if (preview)
    preview.classList.toggle(
      "is-overflowing",
      preview.scrollHeight > preview.clientHeight + 1,
    );
}
