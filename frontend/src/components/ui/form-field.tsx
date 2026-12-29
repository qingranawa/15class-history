import {
  cloneElement,
  isValidElement,
  useId,
  type ReactElement,
  type ReactNode,
} from "react";

/** 统一表单标签、辅助说明与控件间距，保留原生控件可访问性。 */
export function FormField({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: string;
  children: ReactNode;
}) {
  const hintId = useId();
  let control = children;
  if (isValidElement(children)) {
    const existing = (children as ReactElement<{ "aria-describedby"?: string }>)
      .props["aria-describedby"];
    const describedBy = hint
      ? [existing, hintId].filter(Boolean).join(" ")
      : existing;
    control = describedBy
      ? cloneElement(
          children as ReactElement<{ "aria-describedby"?: string }>,
          { "aria-describedby": describedBy },
        )
      : children;
  }
  return (
    <div className="ui-form-field">
      <label>
        {label}
        {control}
      </label>
      {hint && (
        <p id={hintId} className="ui-form-field__hint">
          {hint}
        </p>
      )}
    </div>
  );
}
