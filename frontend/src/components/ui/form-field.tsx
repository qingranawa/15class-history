import { useId, type ReactNode } from "react";

/** 统一表单标签、辅助说明与控件间距，保留原生控件可访问性。 */
export function FormField({ label, hint, children }: {
  label: string;
  hint?: string;
  children: ReactNode;
}) {
  const hintId = useId();
  return (
    <div className="ui-form-field">
      <label>{label}{children}</label>
      {hint && <p id={hintId} className="ui-form-field__hint">{hint}</p>}
    </div>
  );
}
