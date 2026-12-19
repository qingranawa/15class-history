import { Suspense, useEffect, useState } from "react";
import { LoadingState } from "@/components/ui/states";
import type { SearchFilter } from "./search-records";

import { lazyQuerySurface } from "@/api/lazy-query-surface";

import { Button } from "@/components/ui/button";

const Search = lazyQuerySurface(() => import("./ArchiveSearch").then(({ ArchiveSearch }) => ArchiveSearch));

export function ArchiveSearchEntry({ reading }: { reading: boolean }) {
  const [open, setOpen] = useState(false);
  // The caller keys this entry to the archive session. Keep input only, never hits.
  const [value, setValue] = useState("");
  // null means never searched; an explicit empty query means all visible records.
  const [keyword, setKeyword] = useState<string | null>(null);
  const [filter, setFilter] = useState<SearchFilter | null>(null);

  useEffect(() => {
    if (reading) {
      setOpen(false);
      return;
    }
    const onShortcut = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || event.altKey ||
          !(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== "k") return;
      if (document.querySelector("dialog[open]")) return;
      event.preventDefault();
      setOpen(true);
    };
    document.addEventListener("keydown", onShortcut);
    return () => document.removeEventListener("keydown", onShortcut);
  }, [reading]);

  return (
    <>
      <Button variant="unstyled"
        type="button" className="archive-search-trigger" aria-haspopup="dialog"
        aria-keyshortcuts="Control+k Meta+k" onClick={() => setOpen(true)}
      >
        <span aria-hidden="true">🔍</span>
        <span>搜索全部史事</span>
        <kbd aria-hidden="true">Ctrl / ⌘ K</kbd>
      </Button>
      {open && !reading && (
        <Suspense fallback={<LoadingState label="正在打开搜索" />}>
          <Search close={() => setOpen(false)} value={value} setValue={setValue}
            keyword={keyword} setKeyword={setKeyword} savedFilter={filter} setFilter={setFilter} />
        </Suspense>
      )}
    </>
  );
}
