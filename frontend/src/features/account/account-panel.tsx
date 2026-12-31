import type { ReactNode } from "react";
const dateFormat = new Intl.DateTimeFormat("zh-CN", {
  year: "numeric",
  month: "numeric",
  day: "numeric",
});
export function dateLabel(value: string | null | undefined) {
  if (!value) return "时间未知";
  const stamp = /^\d{4}-\d\d-\d\d[ T]\d\d:\d\d:\d\d$/.test(value)
    ? value.replace(" ", "T") + "Z"
    : value;
  const date = new Date(stamp);
  return Number.isNaN(date.getTime()) ? "时间未知" : dateFormat.format(date);
}

export function Panel({
  heading,
  description,
  children,
  caption,
}: {
  heading: string;
  description: string;
  children: ReactNode;
  caption?: ReactNode;
}) {
  const id = `personal-panel-${heading.replace(/\s+/g, "-")}`;
  return (
    <section className="account-panel" aria-labelledby={id}>
      <header>
        <div>
          <h2 id={id}>{heading}</h2>
          <p className="account-secondary">{description}</p>
        </div>
        {caption}
      </header>
      {children}
    </section>
  );
}
