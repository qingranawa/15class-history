import { Link } from "@tanstack/react-router";
import { useEffect, useRef, type MouseEvent } from "react";
import {
  LEGACY_GRADES, updateLegacyViewSearch, type LegacySearch, type LegacyView,
} from "@/app/legacy-routing";
import { withoutRecordReader, type getArchiveView } from "./model";

const groups = [
  ["史事", [
    ["zhengshi", "正史", "📜"],
    ["waishi", "外史", "📖"],
    ["xishi", "戏史", "🎭"],
    ["latest", "最新", "🆕"],
  ]],
  ["史书栏目", [
    ["biographies", "列传", ""],
    ["committee", "委员会史", ""],
    ["timeline", "大事年表", ""],
    ["topics", "专题史", ""],
  ]],
  ["资料与统计", [
    ["characters", "相关人物", "👥"],
    ["stats", "统计", "📊"],
  ]],
] as const;

function changeView(previous: LegacySearch, next: LegacyView) {
  return updateLegacyViewSearch(withoutRecordReader(previous), next);
}

export function ArchiveFilters({ state }: { state: ReturnType<typeof getArchiveView> }) {
  const details = useRef<HTMLDetailsElement>(null);
  const toggle = useRef<HTMLElement>(null);
  const desktop = useRef<MediaQueryList | null>(null);

  useEffect(() => {
    const node = details.current;
    if (!node) return;
    const query = window.matchMedia("(min-width: 768px)");
    desktop.current = query;
    const sync = () => { node.open = query.matches; };
    const closeOutside = (event: PointerEvent) => {
      if (!query.matches && event.target instanceof Node && !node.contains(event.target)) node.open = false;
    };
    sync();
    query.addEventListener("change", sync);
    document.addEventListener("pointerdown", closeOutside);
    return () => {
      query.removeEventListener("change", sync);
      document.removeEventListener("pointerdown", closeOutside);
    };
  }, []);

  function closeFilter() {
    if (!details.current || desktop.current?.matches) return;
    details.current.open = false;
    toggle.current?.focus();
  }

  function handleLink(event: MouseEvent) {
    if (!event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey) closeFilter();
  }

  return (
    <div className="archive-filter-bar">
      <details
        className="archive-filter"
        ref={details}
        onKeyDown={(event) => {
          if (event.key !== "Escape" || !details.current?.open || desktop.current?.matches) return;
          event.preventDefault();
          closeFilter();
        }}
      >
        <summary ref={toggle}>筛选 <span aria-hidden="true">⌄</span></summary>
        <nav className="archive-filter-panel" aria-label="史事与栏目">
          {groups.map(([title, entries]) => (
            <div className="archive-filter-group" role="group" aria-label={title} key={title}>
              <span className="archive-filter-heading" aria-hidden="true">{title}</span>
              <div className="archive-choices">
                {entries.map(([view, label, icon]) => (
                  <Link
                    key={view} to="/" preload={false} resetScroll={false}
                    aria-current={state.view === view || (state.view === "grade" && view === "zhengshi") ? "page" : undefined}
                    search={(previous) => changeView(previous, view)} onClick={handleLink}
                  >
                    {icon && <span aria-hidden="true">{icon} </span>}{label}
                  </Link>
                ))}
              </div>
            </div>
          ))}
          {(state.view === "grade" || state.view === "zhengshi") && (
            <div className="archive-term" role="group" aria-label="选择学期">
              {LEGACY_GRADES.map((grade) => (
                <Link
                  key={grade} to="/" preload={false} resetScroll={false}
                  aria-current={state.grade === grade ? "page" : undefined}
                  search={(previous) => ({ ...changeView(previous, "grade"), grade })} onClick={handleLink}
                >
                  {grade}
                </Link>
              ))}
            </div>
          )}
        </nav>
      </details>
      <span className="archive-filter-current" aria-live="polite">{state.label}</span>
    </div>
  );
}
