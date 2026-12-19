import { useId, type ReactNode } from "react";
import "@/styles/states.css";

import { Button } from "@/components/ui/button";

export function Spinner({ label, size = "small" }: { label?: string; size?: "small" | "medium" }) {
  return (
    <span
      className={`ui-state__spinner ui-state__spinner--${size}`}
      role={label ? "status" : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
    />
  );
}

export function LoadingState({ label = "正在加载" }: { label?: string }) {
  return (
    <div className="ui-state ui-state--loading" role="status" aria-busy="true">
      <Spinner />
      <span>{label}</span>
    </div>
  );
}

export function Skeleton({ className = "" }: { className?: string }) {
  return <span className={`ui-skeleton${className ? ` ${className}` : ""}`} aria-hidden="true" />;
}

export function EmptyState({
  eyebrow,
  title,
  description,
  note,
  icon,
  action,
  variant = "compact",
}: {
  eyebrow?: string;
  title: string;
  description?: string;
  note?: string;
  icon?: ReactNode;
  action?: ReactNode;
  variant?: "compact" | "default" | "editorial";
}) {
  const titleId = useId();
  const emptyIcon = icon ?? (
    <svg viewBox="0 0 48 48" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
      <path d="M24 13c-5-4-11-4-17-2v26c7-2 12-1 17 3m0-27c5-4 11-4 17-2v26c-7-2-12-1-17 3m0-27v27" />
      <path d="M11 17c4-1 7 0 10 2m-10 5c4-1 7 0 10 2m16-9c-4-1-7 0-10 2m10 5c-4-1-7 0-10 2" />
    </svg>
  );
  return (
    <section className={`ui-state ui-state--empty${variant === "editorial" ? " ui-state--empty-editorial" : ""}`} aria-labelledby={titleId}>
      <span className="ui-state__empty-icon" aria-hidden="true">{emptyIcon}</span>
      {eyebrow && <p className="ui-state__eyebrow">{eyebrow}</p>}
      <h2 id={titleId}>{title}</h2>
      {description && <p>{description}</p>}
      {note && <p className="ui-state__note">{note}</p>}
      {action && <div className="ui-state__empty-actions">{action}</div>}
    </section>
  );
}

export function ErrorState({
  title = "暂时无法完成请求",
  description,
  retryLabel = "重试",
  onRetry,
  recovery,
  variant = "default",
}: {
  title?: string;
  description?: string;
  retryLabel?: string;
  onRetry?: () => void;
  recovery?: ReactNode;
  variant?: "default" | "editorial";
}) {
  return (
    <section className={`ui-state ui-state--error${variant === "editorial" ? " ui-state--error-editorial" : ""}`} role="alert">
      <svg className="ui-state__icon" aria-hidden="true" viewBox="0 0 24 24" fill="none">
        <circle cx="12" cy="12" r="9" stroke="currentColor" strokeWidth="1.7" />
        <path d="M12 7.5v5.25M12 16.5h.01" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" />
      </svg>
      <div className="ui-state__copy">
        <h2>{title}</h2>
        {description && <p>{description}</p>}
      </div>
      {(onRetry || recovery) && <div className="ui-state__actions">
        {onRetry && <Button variant="outline" size="sm" className="ui-state__retry" onClick={onRetry} type="button">{retryLabel}</Button>}
        {recovery}
      </div>}
    </section>
  );
}
