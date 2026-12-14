import type { PublicCommemoration } from "./public-home-contract";

export function CommemorationBanner({ item }: { item: PublicCommemoration | null | undefined }) {
  if (!item) return null;
  const years = item.yearsSince;
  const description = years === null ? item.description : years === 0 ? "今日为成立纪念日"
    : `今天是第 ${years} 周年${item.description ? ` · ${item.description}` : ""}`;
  return (
    <aside className="archive-commemoration" aria-live="polite">
      <strong>{item.title}</strong>
      {description && <span>{description}</span>}
    </aside>
  );
}
