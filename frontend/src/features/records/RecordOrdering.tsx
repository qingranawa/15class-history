import { useRouteNavigate } from "@/app/navigation";
import { lazy, Suspense } from "react";
import type { LegacySearch } from "@/app/legacy-routing";
import { type getArchiveView } from "./model";

const OrderSortSelect = lazy(() =>
  import("./OrderSortSelect").then(({ OrderSortSelect }) => ({
    default: OrderSortSelect,
  })),
);
const OrderToggles = lazy(() =>
  import("./OrderToggles").then(({ OrderToggles }) => ({
    default: OrderToggles,
  })),
);

export function RecordOrdering({
  state,
  layoutOnly = false,
}: {
  state: ReturnType<typeof getArchiveView>;
  layoutOnly?: boolean;
}) {
  const navigate = useRouteNavigate();

  function updateSearch(edit: (next: LegacySearch) => void) {
    void navigate({
      to: "/",
      resetScroll: false,
      search: (previous) => {
        const next: LegacySearch = { ...previous };
        edit(next);
        return next;
      },
    });
  }

  return (
    <div className="archive-sort" aria-label="史事排序与布局">
      <div className="archive-sort__criteria">
        {!layoutOnly && (
          <>
            <label className="sr-only" htmlFor="archive-record-sort">
              排序
            </label>
            <Suspense
              fallback={<span className="archive-order-control-loading" />}
            >
              <OrderSortSelect
                value={state.sort}
                onChange={(value) =>
                  updateSearch((next) => {
                    next.recordSort = value;
                  })
                }
              />
            </Suspense>
          </>
        )}
        <Suspense fallback={<span className="archive-order-control-loading" />}>
          <OrderToggles
            descending={layoutOnly ? undefined : state.descending}
            grid={state.grid}
            onDirectionChange={
              layoutOnly
                ? undefined
                : () =>
                    updateSearch((next) => {
                      next.recordOrder =
                        next.recordOrder === "desc" ? "asc" : "desc";
                    })
            }
            onLayoutChange={(layout) =>
              updateSearch((next) => {
                if (layout === "grid") next.layout = "grid";
                else delete next.layout;
              })
            }
          />
        </Suspense>
      </div>
    </div>
  );
}
