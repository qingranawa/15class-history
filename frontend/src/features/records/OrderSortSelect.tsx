import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import type { getArchiveView } from "./model";

export function OrderSortSelect({ value, onChange }: {
  value: ReturnType<typeof getArchiveView>["sort"];
  onChange: (value: string) => void;
}) {
  return (
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger id="archive-record-sort" className="archive-sort__select" aria-label="排序方式">
        <SelectValue />
      </SelectTrigger>
      <SelectContent align="start">
        <SelectItem value="date">时间顺序</SelectItem>
        <SelectItem value="characters">涉及人物最多</SelectItem>
        <SelectItem value="length">字数最多</SelectItem>
      </SelectContent>
    </Select>
  );
}
