import "@/styles/states.css";

export function Spinner({
  label,
  size = "small",
}: {
  label?: string;
  size?: "small" | "medium";
}) {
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
