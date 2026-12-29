import { useCallback, type ReactNode } from "react";
import { CalendarDays } from "lucide-react";
import { calendarDateLabel, previewText } from "./model";

type PreviewState = {
  source: string;
  rendered?: string;
  layout?: string;
  shortened?: boolean;
};
// Keep the authorized source in memory, not in duplicated DOM attributes.
const previews = new WeakMap<HTMLElement, PreviewState>();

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
  const sourceText = preview == null ? null : previewText(preview);
  const attachPreview = useCallback(
    (node: HTMLParagraphElement | null) => {
      if (node && sourceText !== null)
        previews.set(node, { source: sourceText });
    },
    [sourceText],
  );
  return (
    <>
      <span className="archive-date">
        <CalendarDays aria-hidden="true" />
        {calendarDateLabel(date ?? "") ?? "日期未录"}
      </span>
      {source && <span className="chapter-source">来源：{source}</span>}
      <Heading className="archive-card-title">{title}</Heading>
      {sourceText !== null && (
        <p className="archive-preview" ref={attachPreview}>
          <span>{sourceText}</span>
        </p>
      )}
      {commentary && <p className="archive-commentary">{commentary}</p>}
      <span className="archive-more">{action} →</span>
    </>
  );
}

/** Generate a genuinely fitting text excerpt, never leave hidden text under a mask.
 * A card is itself the full-reading link; the visible ellipsis explains the excerpt. */
export function markArchivePreview(card: HTMLElement) {
  const preview = card.querySelector<HTMLElement>(".archive-preview");
  const text = preview?.querySelector("span");
  const state = preview && previews.get(preview);
  if (!preview || !text || !state || preview.clientWidth === 0) return;
  const style = getComputedStyle(preview);
  const layout = [
    preview.clientWidth,
    style.maxHeight,
    style.fontSize,
    style.lineHeight,
    style.fontFamily,
    style.fontWeight,
  ].join(":");
  const fits = () =>
    preview.scrollHeight <= preview.clientHeight + 1 &&
    preview.scrollWidth <= preview.clientWidth + 1;
  if (state.layout === layout && state.rendered === text.textContent && fits())
    return;
  text.textContent = state.source;
  let shortened = false;
  if (!fits()) {
    const chars = Array.from(state.source);
    let low = 0;
    let high = chars.length;
    const shortenedText = (count: number) =>
      chars.slice(0, count).join("").trimEnd() + "…";
    // The largest fitting prefix preserves the existing line budget at every width.
    while (low < high) {
      const mid = Math.ceil((low + high) / 2);
      text.textContent = shortenedText(mid);
      if (fits()) low = mid;
      else high = mid - 1;
    }
    text.textContent = shortenedText(low);
    shortened = true;
  }
  state.rendered = text.textContent ?? "";
  state.layout = layout;
  state.shortened = shortened;
  preview.classList.toggle("is-overflowing", shortened);
}
