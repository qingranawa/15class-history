import { lazy, Suspense, useEffect, useState } from "react";
import { Shuffle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { LoadingState } from "@/components/ui/states";
import { lazyQuerySurface } from "@/api/lazy-query-surface";
import type { getArchiveView } from "./model";
import type { SearchFilter } from "./search-records";
import { ArchiveSearchEntry } from "./ArchiveSearchEntry";
import "./archive-catalog.css";

const RandomDialog = lazyQuerySurface(() =>
  import("./RandomReading").then((module) => module.RandomDialog),
);
const loadArchiveFilters = () => import("./ArchiveFilters");
const ArchiveFilters = lazy(() =>
  loadArchiveFilters().then((module) => ({ default: module.ArchiveFilters })),
);
const ArchiveTerms = lazy(() =>
  loadArchiveFilters().then((module) => ({ default: module.ArchiveTerms })),
);
const RecordOrdering = lazy(() =>
  import("./RecordOrdering").then((module) => ({
    default: module.RecordOrdering,
  })),
);
function RandomEntry({
  reading,
  visible,
}: {
  reading: boolean;
  visible: boolean;
}) {
  const [open, setOpen] = useState(false);
  // The caller keys this entry to the session. Keep input only, never results.
  const [filter, setFilter] = useState<SearchFilter | null>(null);
  useEffect(() => {
    if (reading || !visible) setOpen(false);
  }, [reading, visible]);
  if (!visible) return null;
  return (
    <>
      <Button
        variant="unstyled"
        className="archive-random-trigger"
        type="button"
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
      >
        <Shuffle size={16} aria-hidden="true" /> 随机品读
      </Button>
      {open && !reading && (
        <Suspense fallback={<LoadingState label="正在打开随机品读" />}>
          <RandomDialog
            close={() => setOpen(false)}
            savedFilter={filter}
            setFilter={setFilter}
          />
        </Suspense>
      )}
    </>
  );
}

export default function ArchiveCatalog({
  state,
  scope,
  searchKey,
  reading,
  randomVisible,
  needsGrade,
}: {
  state: ReturnType<typeof getArchiveView>;
  scope: string;
  searchKey: string;
  reading: boolean;
  randomVisible: boolean;
  needsGrade: boolean;
}) {
  const hasTerms = state.view === "grade" || state.view === "zhengshi";
  const showOrdering = !!state.type && !needsGrade;
  return (
    <section className="archive-catalog" aria-label="卷目">
      <header className="archive-catalog__heading">
        <p lang="en">CONTENTS</p>
        <h2>卷目</h2>
      </header>
      <Suspense
        fallback={<div className="archive-filter-loading" aria-hidden="true" />}
      >
        <ArchiveFilters state={state} />
      </Suspense>
      <div className="archive-actions">
        <ArchiveSearchEntry key={searchKey} reading={reading} />
        <RandomEntry
          key={scope}
          reading={!!state.readingId}
          visible={randomVisible}
        />
      </div>
      {(hasTerms || showOrdering) && (
        <div className="archive-catalog__controls">
          <span className="archive-catalog-context">
            {state.view === "grade" ? "正史" : state.label}
          </span>
          {hasTerms && (
            <Suspense
              fallback={<div className="archive-term" aria-hidden="true" />}
            >
              <ArchiveTerms state={state} />
            </Suspense>
          )}
          {showOrdering && (
            <Suspense
              fallback={
                <div className="archive-ordering-loading" aria-hidden="true" />
              }
            >
              <RecordOrdering
                state={state}
                layoutOnly={state.view === "latest"}
              />
            </Suspense>
          )}
        </div>
      )}
    </section>
  );
}
