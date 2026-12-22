import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import type { RecordSort } from "./model";
import { orderSortLabels } from "./order-sort-labels";

export function OrderSortOptions({
  value,
  onChange,
}: {
  value: RecordSort;
  onChange: (value: string) => void;
}) {
  return (
    <Select value={value} onValueChange={onChange} defaultOpen>
      <SelectTrigger
        id="archive-record-sort"
        className="archive-sort__select"
        aria-label="排序方式"
      >
        <SelectValue />
      </SelectTrigger>
      <SelectContent align="start">
        {Object.entries(orderSortLabels).map(([sort, label]) => (
          <SelectItem key={sort} value={sort}>
            {label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
