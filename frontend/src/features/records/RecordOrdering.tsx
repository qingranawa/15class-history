import { useNavigate } from "@tanstack/react-router";
import { lazy, Suspense } from "react";
import { updateLegacyViewSearch, type LegacySearch } from "@/app/legacy-routing";
import { type getArchiveView } from "./model";

const OrderSortSelect = lazy(() => import("./OrderSortSelect").then(({ OrderSortSelect }) => ({ default: OrderSortSelect })));
const OrderToggles = lazy(() => import("./OrderToggles").then(({ OrderToggles }) => ({ default: OrderToggles })));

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
    <div className="archive-sort" aria-label="史事排序与布局">
      <div className="archive-sort__criteria">
        <label htmlFor="archive-record-sort">排序</label>
        <Suspense fallback={<span className="archive-order-control-loading" />}>
          <OrderSortSelect
            value={state.sort}
            onChange={(value) =>
              updateSearch((next) => {
                next.recordSort = value;
              })
            }
          />
        </Suspense>
        <Suspense fallback={<span className="archive-order-control-loading" />}>
          <OrderToggles
            descending={state.descending}
            grid={state.grid}
            onDirectionChange={() =>
              updateSearch((next) => {
                next.recordOrder = state.descending ? "asc" : "desc";
              })
            }
            onLayoutChange={(value) => {
              try {
                window.localStorage.setItem("15class-history-layout", value);
              } catch {
                /* storage can be disabled */
              }
              updateSearch((next) => {
                next.layout = value;
              });
            }}
          />
        </Suspense>
      </div>
    </div>
  );
}
