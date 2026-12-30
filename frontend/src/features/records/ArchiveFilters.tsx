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
import { getArchiveView, withoutRecordReader } from "./model";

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
      {[null, ...LEGACY_GRADES].map((grade) => (
        <Link
          key={grade ?? "all"}
          className="archive-catalog-link"
          to={href((previous) =>
            grade
              ? { ...changeView(previous, "grade"), grade }
              : changeView(previous, "zhengshi"),
          )}
          preventScrollReset
          aria-current={
            (
              grade
                ? state.view === "grade" && state.grade === grade
                : state.view === "zhengshi"
            )
              ? "page"
              : undefined
          }
        >
          {grade ?? "全部"}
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
      : getArchiveView({ view: draftView }, draftGrade).label;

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
                    className="archive-catalog-link"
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
        variant="unstyled"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={`切换卷目，当前浏览状态：${state.label}，打开浏览档案`}
        onClick={openSelector}
      >
        <span className="archive-catalog-current">
          <strong>{state.view === "grade" ? "正史" : state.label}</strong>
          {state.grade && (
            <span className="archive-catalog-grade"> · {state.grade}</span>
          )}
        </span>
        <span className="archive-catalog-switch">
          切换卷目
          <span className="archive-filter-chevron" aria-hidden="true" />
        </span>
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
