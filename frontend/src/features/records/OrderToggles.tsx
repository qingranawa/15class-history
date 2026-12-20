import { ArrowDown, ArrowUp, Grid2X2, Rows3 } from "lucide-react";
import { Toggle, ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle";

export function OrderToggles({ descending, grid, onDirectionChange, onLayoutChange }: {
  descending?: boolean | undefined;
  grid: boolean;
  onDirectionChange?: (() => void) | undefined;
  onLayoutChange: (layout: "grid" | "list") => void;
}) {
  return <>
    {descending !== undefined && onDirectionChange && <Toggle
      type="button"
      className="archive-sort__direction"
      aria-label={descending ? "当前降序，切换为升序" : "当前升序，切换为降序"}
      pressed={descending}
      onPressedChange={onDirectionChange}
    >
      {descending ? <ArrowDown aria-hidden="true" /> : <ArrowUp aria-hidden="true" />}
      <span>{descending ? "降序" : "升序"}</span>
    </Toggle>}
    <ToggleGroup
      type="single"
      value={grid ? "grid" : "list"}
      aria-label="史事排列方式"
      className="archive-sort__layout"
      onValueChange={(value) => { if (value) onLayoutChange(value as "grid" | "list"); }}
    >
      <ToggleGroupItem value="list" aria-label="单排" title="单排"><Rows3 aria-hidden="true" /><span>单排</span></ToggleGroupItem>
      <ToggleGroupItem value="grid" aria-label="双排" title="双排"><Grid2X2 aria-hidden="true" /><span>双排</span></ToggleGroupItem>
    </ToggleGroup>
  </>;
}
