import { useId, type ReactNode } from "react";
import { Button } from "./button";
import "@/styles/states.css";

export function LoadingState({ label = "正在加载" }: { label?: string }) {
  return (
    <div className="ui-state ui-state--loading" role="status" aria-busy="true">
      <span className="ui-state__spinner" aria-hidden="true" />
      <span>{label}</span>
    </div>
  );
}

export function EmptyState({
  title,
  description,
  action,
}: {
  title: string;
  description?: string;
  action?: ReactNode;
}) {
  const titleId = useId();
  return (
    <section className="ui-state ui-state--empty" aria-labelledby={titleId}>
      <h2 id={titleId}>{title}</h2>
      {description && <p>{description}</p>}
      {action}
    </section>
  );
}

export function ErrorState({
  title = "暂时无法完成请求",
  description,
  retryLabel = "重试",
  onRetry,
}: {
  title?: string;
  description?: string;
  retryLabel?: string;
  onRetry?: () => void;
}) {
  return (
    <section className="ui-state ui-state--error" role="alert">
      <h2>{title}</h2>
      {description && <p>{description}</p>}
      {onRetry && (
        <Button onClick={onRetry} type="button" variant="outline">
          {retryLabel}
        </Button>
      )}
    </section>
  );
}
