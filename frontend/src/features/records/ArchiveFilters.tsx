import { Link } from "react-router";
import { useRouteNavigate } from "@/app/navigation";
import { useArchiveHref } from "./records-navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import {
  LEGACY_GRADES,
  updateLegacyViewSearch,
  type LegacyGrade,
  type LegacySearch,
  type LegacyView,
} from "@/app/legacy-routing";
import { withoutRecordReader, type getArchiveView } from "./model";

const groups = [
  [
    "史事",
    [
      ["zhengshi", "正史"],
      ["waishi", "外史"],
      ["xishi", "戏史"],
      ["latest", "最新"],
    ],
  ],
  [
    "史书栏目",
    [
      ["biographies", "列传"],
      ["committee", "委员会史"],
      ["timeline", "大事年表"],
      ["topics", "专题史"],
    ],
  ],
  [
    "资料与统计",
    [
      ["characters", "相关人物"],
      ["stats", "统计"],
    ],
  ],
] as const satisfies readonly (readonly [
  string,
  readonly (readonly [LegacyView, string])[],
])[];

function changeView(previous: LegacySearch, next: LegacyView) {
  return updateLegacyViewSearch(withoutRecordReader(previous), next);
}

function isTermView(view: LegacyView) {
  return view === "zhengshi" || view === "grade";
}

function ChoiceButton({
  label,
  selected,
  onClick,
}: {
  label: string;
  selected: boolean;
  onClick: () => void;
}) {
  return (
    <Button
      variant="unstyled"
      type="button"
      aria-pressed={selected}
      onClick={onClick}
    >
      <span>{label}</span>
      {selected && (
        <span className="archive-choice-check" aria-hidden="true">
          ✓
        </span>
      )}
    </Button>
  );
}

export function ArchiveTerms({
  state,
}: {
  state: ReturnType<typeof getArchiveView>;
}) {
  const href = useArchiveHref();
  if (!isTermView(state.view)) return null;
  return (
    <div className="archive-term" role="group" aria-label="选择学期">
      <span className="archive-filter-heading">学期</span>
      <Link
        to={href((previous) => changeView(previous, "zhengshi"))}
        preventScrollReset
        aria-current={state.view === "zhengshi" ? "page" : undefined}
      >
        全部
      </Link>
      {LEGACY_GRADES.map((grade) => (
        <Link
          key={grade}
          to={href((previous) => ({
            ...changeView(previous, "grade"),
            grade,
          }))}
          preventScrollReset
          aria-current={
            state.view === "grade" && state.grade === grade ? "page" : undefined
          }
        >
          {grade}
        </Link>
      ))}
    </div>
  );
}

export function ArchiveFilters({
  state,
}: {
  state: ReturnType<typeof getArchiveView>;
}) {
  const navigate = useRouteNavigate();
  const href = useArchiveHref();
  const [open, setOpen] = useState(false);
  const [draftView, setDraftView] = useState<LegacyView>(state.view);
  const [draftGrade, setDraftGrade] = useState<LegacyGrade>(
    state.grade ?? "八上",
  );

  function openSelector() {
    setDraftView(state.view);
    setDraftGrade(state.grade ?? "八上");
    setOpen(true);
  }

  function confirmSelection() {
    void navigate({
      search: (previous) => {
        const next = changeView(previous as LegacySearch, draftView);
        return draftView === "grade" ? { ...next, grade: draftGrade } : next;
      },
    });
    setOpen(false);
  }

  const targetLabel =
    draftView === "grade"
      ? `${draftGrade}正史`
      : (
          {
            zhengshi: "全部正史",
            waishi: "外史",
            xishi: "戏史",
            latest: "最新史事",
            characters: "相关人物",
            biographies: "列传",
            committee: "委员会史",
            timeline: "大事年表",
            topics: "专题史",
            stats: "统计",
          } satisfies Record<Exclude<LegacyView, "grade">, string>
        )[draftView];

  return (
    <div className="archive-filter-bar">
      <nav className="archive-desktop-navigation" aria-label="史事与栏目">
        <div className="archive-category-groups">
          {groups.map(([title, entries]) => (
            <div
              className="archive-filter-group"
              role="group"
              aria-label={title}
              key={title}
            >
              <span className="archive-filter-heading">{title}</span>
              <div className="archive-choices">
                {entries.map(([view, label]) => (
                  <Link
                    key={view}
                    to={href((previous) => changeView(previous, view))}
                    preventScrollReset
                    aria-current={
                      state.view === view ||
                      (state.view === "grade" && view === "zhengshi")
                        ? "page"
                        : undefined
                    }
                  >
                    {label}
                  </Link>
                ))}
              </div>
            </div>
          ))}
        </div>
      </nav>

      <Button
        type="button"
        className="archive-mobile-trigger"
        variant="outline"
        aria-label={`当前浏览状态：${state.label}，打开浏览档案`}
        onClick={openSelector}
      >
        <span>{state.label}</span>
        <span className="archive-filter-chevron" aria-hidden="true" />
      </Button>

      <Dialog open={open} onOpenChange={setOpen} title="浏览档案">
        <div className="archive-selection-content">
          {groups.map(([title, entries]) => (
            <fieldset className="archive-selection-group" key={title}>
              <legend>{title}</legend>
              <div className="archive-selection-choices">
                {entries.map(([view, label]) => (
                  <ChoiceButton
                    key={view}
                    label={label}
                    selected={
                      draftView === view ||
                      (draftView === "grade" && view === "zhengshi")
                    }
                    onClick={() => setDraftView(view)}
                  />
                ))}
              </div>
            </fieldset>
          ))}
          {isTermView(draftView) && (
            <fieldset className="archive-selection-group archive-selection-terms">
              <legend>学期</legend>
              <div className="archive-selection-choices archive-selection-term-grid">
                <ChoiceButton
                  label="全部"
                  selected={draftView === "zhengshi"}
                  onClick={() => setDraftView("zhengshi")}
                />
                {LEGACY_GRADES.map((grade) => (
                  <ChoiceButton
                    key={grade}
                    label={grade}
                    selected={draftView === "grade" && draftGrade === grade}
                    onClick={() => {
                      setDraftGrade(grade);
                      setDraftView("grade");
                    }}
                  />
                ))}
              </div>
            </fieldset>
          )}
        </div>
        <footer className="archive-selection-footer">
          <Button type="button" onClick={confirmSelection}>
            查看{targetLabel}
          </Button>
        </footer>
      </Dialog>
    </div>
  );
}
