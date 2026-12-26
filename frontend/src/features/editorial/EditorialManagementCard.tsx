import type { ReactNode } from "react";
import { ChevronDown } from "lucide-react";
import { Button } from "@/components/ui/button";

export function editorialExcerpt(content: string | null | undefined) {
  const text = (content ?? "")
    .replace(/\[(?:\/?)(?:b|l|=|poem)\]/g, "")
    .replace(/\[([^\[\]\r\n]+)\]\(([^)\r\n]*)\)/g, "$1")
    .replace(/\*\*([^*\r\n]+)\*\*|`([^`\r\n]+)`/g, "$1$2")
    .replace(/\s+/g, " ")
    .trim();
  const characters = Array.from(text);
  return characters.length > 200
    ? characters.slice(0, 200).join("") + "…"
    : text;
}

export function EditorialManagementCard({
  id,
  title,
  meta,
  excerpt,
  actions,
  expanded,
  onToggle,
  children,
  controls,
  hint,
  heading,
  titleHeading = false,
}: {
  id: number;
  title: string;
  meta: ReactNode;
  excerpt?: string | null | undefined;
  actions?: ReactNode;
  expanded: boolean;
  onToggle: () => void;
  children?: ReactNode;
  controls?: string | undefined;
  hint?: ReactNode;
  heading?: ReactNode;
  titleHeading?: boolean;
}) {
  const titleButton = (
    <Button
      type="button"
      variant="unstyled"
      className="editorial-management-title"
      data-record-trigger={id}
      aria-pressed={expanded}
      aria-controls={expanded ? controls : undefined}
      onClick={onToggle}
    >
      <ChevronDown size={16} aria-hidden="true" />
      {heading}
      {title}
      {hint}
    </Button>
  );
  return (
    <li
      className="editorial-card editorial-card--management"
      data-expanded={expanded ? "true" : undefined}
    >
      {titleHeading ? (
        <h3 className="editorial-management-heading">{titleButton}</h3>
      ) : (
        titleButton
      )}
      <p className="editorial-management-meta">{meta}</p>
      {excerpt !== undefined && (
        <p className="editorial-management-excerpt">
          {editorialExcerpt(excerpt) || "暂无可预览正文"}
        </p>
      )}
      {actions && <div className="editorial-management-actions">{actions}</div>}
      {children}
    </li>
  );
}
