import { ArrowUp, Grid2X2, Rows3 } from "lucide-react";
import { Toggle } from "@/components/ui/toggle";

export function OrderToggles({
  descending,
  grid,
  onDirectionChange,
  onLayoutChange,
}: {
  descending?: boolean | undefined;
  grid: boolean;
  onDirectionChange?: (() => void) | undefined;
  onLayoutChange: (layout: "grid" | "list") => void;
}) {
  return (
    <>
      {descending !== undefined && onDirectionChange && (
        <Toggle
          type="button"
          className="archive-sort__direction"
          aria-label={
            descending ? "当前降序，切换为升序" : "当前升序，切换为降序"
          }
          title={descending ? "当前降序，切换为升序" : "当前升序，切换为降序"}
          pressed={descending}
          onPressedChange={onDirectionChange}
        >
          <ArrowUp aria-hidden="true" />
        </Toggle>
      )}
      <div
        role="group"
        aria-label="史事排列方式"
        className="archive-sort__layout"
      >
        <Toggle
          type="button"
          aria-label="单列布局"
          title="单列布局"
          pressed={!grid}
          onPressedChange={(pressed) => {
            if (pressed) onLayoutChange("list");
          }}
        >
          <Rows3 aria-hidden="true" />
        </Toggle>
        <Toggle
          type="button"
          aria-label="双列瀑布流布局"
          title="双列瀑布流布局"
          pressed={grid}
          onPressedChange={(pressed) => {
            if (pressed) onLayoutChange("grid");
          }}
        >
          <Grid2X2 aria-hidden="true" />
        </Toggle>
      </div>
    </>
  );
}
