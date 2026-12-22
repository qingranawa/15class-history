import { ChevronDown, LoaderCircle } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import type { OrderSortOptions } from "./OrderSortOptions";
import type { RecordSort } from "./model";
import { orderSortLabels } from "./order-sort-labels";
import "@/styles/select.css";

export function OrderSortSelect({ value, onChange }: {
  value: RecordSort;
  onChange: (value: string) => void;
}) {
  const [Options, setOptions] = useState<typeof OrderSortOptions | null>(null);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const pending = useRef<symbol | null>(null);
  useEffect(
    () => () => {
      pending.current = null;
    },
    [],
  );

  function cancel() {
    pending.current = null;
    setLoading(false);
  }

  async function activate(trigger: HTMLButtonElement) {
    if (pending.current !== null) {
      cancel();
      return;
    }
    trigger.focus({ preventScroll: true });
    const request = Symbol();
    pending.current = request;
    setLoading(true);
    setFailed(false);
    try {
      const options = await import("./OrderSortOptions");
      if (pending.current === request)
        setOptions(() => options.OrderSortOptions);
    } catch {
      if (pending.current === request) setFailed(true);
    } finally {
      if (pending.current === request) {
        pending.current = null;
        setLoading(false);
      }
    }
  }

  if (Options) return <Options value={value} onChange={onChange} />;

  // The closed control needs only its accessible name, value and existing
  // style. Fetch the real Radix selector on demand, and open it on first intent.
  return (
    <>
      <Button
        variant="unstyled"
        size={null}
        id="archive-record-sort"
        type="button"
        role="combobox"
        aria-label="排序方式"
        aria-haspopup="listbox"
        aria-autocomplete="none"
        aria-expanded={false}
        aria-busy={loading || undefined}
        data-state="closed"
        className="ui-select__trigger archive-sort__select"
        style={{ flexShrink: 1 }}
        onClick={(event) => {
          void activate(event.currentTarget);
        }}
        onBlur={() => {
          if (pending.current !== null) cancel();
        }}
        onKeyDown={(event) => {
          if (event.key === "Escape" && pending.current !== null) {
            event.preventDefault();
            cancel();
          } else if (["ArrowDown", "ArrowUp"].includes(event.key)) {
            event.preventDefault();
            if (pending.current === null) void activate(event.currentTarget);
          }
        }}
      >
        <span>{orderSortLabels[value]}</span>
        <span className="ui-select__icon" aria-hidden="true">
          {loading ? (
            <LoaderCircle size={16} className="animate-spin" />
          ) : (
            <ChevronDown size={16} />
          )}
        </span>
      </Button>
      {loading && (
        <span className="sr-only" role="status">
          正在打开排序选项
        </span>
      )}
      {failed && (
        <span className="sr-only" role="alert">
          排序选项加载失败，按下按钮重试。
        </span>
      )}
    </>
  );
}
