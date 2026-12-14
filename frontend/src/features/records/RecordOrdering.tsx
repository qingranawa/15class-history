import { useNavigate } from "@tanstack/react-router";
import { updateLegacyViewSearch, type LegacySearch } from "@/app/legacy-routing";
import { type getArchiveView } from "./model";

export function RecordOrdering({ state }: { state: ReturnType<typeof getArchiveView> }) {
  const navigate = useNavigate({ from: "/" });

  function updateSearch(edit: (next: LegacySearch) => void) {
    void navigate({
      to: "/",
      resetScroll: false,
      search: (previous) => {
        const next = updateLegacyViewSearch(previous, state.view);
        if (state.grade) next.grade = state.grade;
        next.recordSort = state.sort;
        next.recordOrder = state.descending ? "desc" : "asc";
        edit(next);
        return next;
      },
    });
  }

  return (
    <div role="group" className="archive-sort" aria-label="史事排序与布局">
      <label htmlFor="archive-record-sort">排序：</label>
      <select
        id="archive-record-sort" value={state.sort}
        onChange={(event) => { const sort = event.currentTarget.value; updateSearch((next) => { next.recordSort = sort; }); }}
      >
        <option value="date">时间顺序</option>
        <option value="characters">涉及人物最多</option>
        <option value="length">字数最多</option>
      </select>
      <button type="button" onClick={() => updateSearch((next) => { next.recordOrder = state.descending ? "asc" : "desc"; })}>
        {state.descending ? "↓ 降序" : "↑ 升序"}
      </button>
      <span aria-hidden="true" className="archive-controls-separator" />
      <button
        type="button" className="archive-layout-toggle" aria-pressed={state.grid}
        title={state.grid ? "切换到单排" : "切换到双排"}
        onClick={() => updateSearch((next) => { if (state.grid) delete next.layout; else next.layout = "grid"; })}
      >
        {state.grid ? "⊞ 单排" : "⊞ 双排"}
      </button>
    </div>
  );
}
