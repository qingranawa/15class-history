import { useEffect, useRef, useState, type ReactNode } from "react";
import { Search, X } from "lucide-react";
import { Button } from "./button";
import { Input, NumberInput, Select } from "./controls";
import { Dialog } from "./dialog";
import "./search-toolbar.css";

type Options = readonly (readonly [string | number, ReactNode])[];
export type SearchFields = Record<
  string,
  {
    label: string;
    value: string;
    defaultValue?: string;
    options?: Options;
    placeholder?: string;
    maxLength?: number;
    pattern?: string;
    min?: number;
    max?: number;
  }
>;
type Values<F extends SearchFields> = { [K in keyof F]: string };

export function SearchToolbar<F extends SearchFields>({
  title,
  fields,
  onApply,
  count,
  actions,
  disabled,
  validate,
}: {
  title: string;
  fields: F;
  onApply: (values: Values<F>) => boolean | void;
  count?: number | null | undefined;
  actions?: ReactNode;
  disabled?: boolean;
  validate?: (values: Values<F>) => string | undefined;
}) {
  const values = Object.fromEntries(
    Object.entries(fields).map(([key, f]) => [key, f.value]),
  ) as Values<F>;
  const defaults = Object.fromEntries(
    Object.entries(fields).map(([key, f]) => [key, f.defaultValue ?? ""]),
  ) as Values<F>;
  const active = Object.keys(fields).filter(
    (key) => values[key] !== defaults[key],
  );
  const [draft, setDraft] = useState<Values<F> | null>(null);
  const [error, setError] = useState("");
  const first = useRef<HTMLInputElement>(null);
  const opened = draft !== null;
  useEffect(() => {
    if (!opened) return;
    // Native showModal may reset focus during the dialog's first mount.
    // Wait until it is open and committed before focusing the search field.
    const frame = requestAnimationFrame(() => {
      const input = first.current;
      if (input?.closest("dialog")?.open) input.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [opened]);
  const close = () => {
    setDraft(null);
    setError("");
  };
  const apply = (next: Values<F>) => {
    const problem = validate?.(next);
    if (problem) {
      setError(problem);
      return;
    }
    if (onApply(next) !== false) close();
  };
  const firstInput = Object.keys(fields).find((key) => !fields[key]?.options);
  return (
    <div className="workspace-search" data-dirty-ignore="">
      <div
        className="workspace-search__toolbar"
        role="group"
        aria-label={`${title}搜索工具栏`}
      >
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={disabled}
          onClick={() => {
            setError("");
            setDraft(values);
          }}
          aria-label={`${title}搜索与筛选`}
          aria-haspopup="dialog"
          aria-expanded={opened}
        >
          <Search size={16} aria-hidden="true" /> 搜索
          {active.length > 0 && (
            <span className="workspace-search__badge">{active.length}</span>
          )}
        </Button>
        {count !== undefined && count !== null && (
          <span className="workspace-search__count" role="status">
            {count} 条结果
          </span>
        )}
        {actions && <div className="workspace-search__actions">{actions}</div>}
      </div>
      {active.length > 0 && (
        <div className="workspace-search__chips" aria-label="已生效搜索条件">
          {active.map((key) => {
            const field = fields[key];
            if (!field) return null;
            const label =
              field.options?.find(([v]) => String(v) === values[key])?.[1] ??
              values[key];
            return (
              <Button
                key={key}
                type="button"
                size="sm"
                variant="ghost"
                className="workspace-search__chip"
                disabled={disabled}
                aria-label={`移除条件：${field.label}`}
                onClick={() => apply({ ...values, [key]: defaults[key] })}
              >
                <span>
                  {field.label}：{label}
                </span>
                <X size={13} aria-hidden="true" />
              </Button>
            );
          })}
        </div>
      )}
      {draft && (
        <Dialog
          title={`搜索与筛选 · ${title}`}
          open
          onOpenChange={(open) => {
            if (!open) close();
          }}
        >
          <form
            className="workspace-search__form"
            data-dirty-ignore=""
            onKeyDown={(event) => {
              // Search inputs may consume the first Escape to clear native text.
              // Close the filter dialog, but let an open shared Select dismiss
              // its own listbox first.
              if (
                event.key === "Escape" &&
                !event.defaultPrevented &&
                !(
                  event.target instanceof Element &&
                  event.target.closest(
                    '[role="listbox"], [role="option"], [aria-expanded="true"]',
                  )
                )
              ) {
                event.preventDefault();
                event.stopPropagation();
                close();
              }
            }}
            onSubmit={(event) => {
              event.preventDefault();
              apply(draft);
            }}
          >
            <div className="workspace-search__fields">
              {Object.entries(fields).map(([key, field]) => {
                const onChange = (value: string) => {
                  setError("");
                  setDraft(
                    (current) => current && { ...current, [key]: value },
                  );
                };
                const control = {
                  "aria-label": field.label,
                  value: draft[key] ?? "",
                };
                return (
                  <label key={key} className="workspace-search__field">
                    <span>{field.label}</span>
                    {field.options ? (
                      <Select
                        {...control}
                        onChange={(event) =>
                          onChange(event.currentTarget.value)
                        }
                      >
                        {field.options.map(([value, label]) => (
                          <option key={value} value={value}>
                            {label}
                          </option>
                        ))}
                      </Select>
                    ) : field.min !== undefined || field.max !== undefined ? (
                      <NumberInput
                        {...control}
                        ref={key === firstInput ? first : undefined}
                        min={field.min}
                        max={field.max}
                        onChange={(event) =>
                          onChange(event.currentTarget.value)
                        }
                      />
                    ) : (
                      <Input
                        {...control}
                        ref={key === firstInput ? first : undefined}
                        type="search"
                        placeholder={field.placeholder}
                        maxLength={field.maxLength}
                        pattern={field.pattern}
                        autoComplete="off"
                        onChange={(event) =>
                          onChange(event.currentTarget.value)
                        }
                      />
                    )}
                  </label>
                );
              })}
            </div>
            {error && <p role="alert">{error}</p>}
            <div className="workspace-search__footer">
              <Button
                type="button"
                variant="ghost"
                onClick={() => {
                  setDraft(defaults);
                  setError("");
                  first.current?.focus();
                }}
              >
                重置条件
              </Button>
              <Button type="button" variant="outline" onClick={close}>
                取消
              </Button>
              <Button type="submit">应用搜索</Button>
            </div>
          </form>
        </Dialog>
      )}
    </div>
  );
}
