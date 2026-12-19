import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle";
import { searchModes, type SearchMode } from "./search-records";

export function SearchModeSelector({ value, onChange }: { value: SearchMode; onChange: (mode: SearchMode) => void }) {
  return <ToggleGroup type="single" className="ui-segments" value={value} aria-label="筛选方式"
    onValueChange={(next) => { if (next && next !== value) onChange(next as SearchMode); }}>
    {searchModes.map(([mode, label]) => <ToggleGroupItem key={mode} value={mode}>{label}</ToggleGroupItem>)}
  </ToggleGroup>;
}
