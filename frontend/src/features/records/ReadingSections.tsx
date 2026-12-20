import { Link, useRouterState } from "@tanstack/react-router";
import { useLayoutEffect, useMemo, useRef, useState, type MouseEvent, type ReactNode } from "react";
import { LEGACY_GRADES, type LegacySearch } from "@/app/legacy-routing";
import { EmptyState, ErrorState } from "@/components/ui/states";
import { ChapterPageSkeleton } from "@/components/ui/page-skeletons";
import { useSession } from "@/session/session-context";
import {
  allYears, useReadingSections, type Chapter, type YearEntry, type YearFilter,
} from "./chapter-data";
import {
  BiographyList, ReadingTimeline, TopicList, type ReadingCard, type RecordMap,
} from "./ChapterCards";
import { ChapterReader } from "./ChapterReader";
import { currentResult, useArchiveCatalogue } from "./data";
import { parseRecordId, type ChapterView } from "./model";
import "./people.css";
import "./reading-sections.css";

import { FormField, NumberInput } from "@/components/ui/controls";
import { FieldSelect } from "@/components/ui/select";

import { Button } from "@/components/ui/button";

const titles = { biographies: "列传", committee: "委员会史", topics: "专题史", timeline: "大事年表" };

function YearControls({ apply }: { apply: (filter: YearFilter) => void }) {
  const [draft, setDraft] = useState(allYears);
  return (
    <form
      className="chapter-controls" aria-label="年表筛选"
      onReset={() => { setDraft(allYears); apply(allYears); }}
      onSubmit={(event) => {
        event.preventDefault();
        apply(draft);
      }}
    >
      <FormField label="年份"><NumberInput name="year" min={1900} max={9999} inputMode="numeric" value={draft.year} onChange={(event) => setDraft({ ...draft, year: event.target.value })} /></FormField>
      <div className="ui-form-field"><span>学期</span><FieldSelect label="学期" value={draft.semester} onChange={(semester) => setDraft({ ...draft, semester })}
        options={[["", "全部"], ...LEGACY_GRADES.map((grade) => [grade, grade] as const)]} /></div>
      <div className="ui-form-field"><span>来源</span><FieldSelect label="来源" value={draft.source} onChange={(source) => setDraft({ ...draft, source })}
        options={[["", "全部"], ["record", "史事"], ["committee_history", "委员会史"]]} /></div>
      <div className="chapter-controls__actions"><Button type="submit">筛选</Button><Button variant="ghost" type="reset">重置</Button></div>
    </form>
  );
}

function Chronology({ items, events, records, filters }: {
  items: Chapter[]; events: YearEntry[]; records: RecordMap; filters: YearFilter;
}) {
  const histories = new Map(items.map((item) => [item.id, item]));
  const years = new Map<string, ReadingCard[]>();
  const unconfirmed = !!filters.semester && !["七上", "七下", "八上"].includes(filters.semester);
  for (const event of events) {
    const official = event.source_type === "record";
    const target = official ? records.get(event.source_id) : histories.get(event.source_id);
    if (!target || ("kind" in target && target.kind !== "committee")) continue;
    if ("kind" in target ? unconfirmed : filters.semester && target.grade !== filters.semester) continue;
    const date = event.event_date ?? "";
    const year = /^\d{4}/.test(date) ? date.slice(0, 4) + "年" : "日期未录";
    const group = years.get(year) ?? [];
    group.push({
      eventId: event.id, target, summary: event.summary ?? "",
      source: official ? "史事" : "委员会史",
    });
    years.set(year, group);
  }
  const sequence = [
    ...new Set(
      [...years.values()].flatMap((cards) =>
        cards.flatMap(({ target }) => ("kind" in target ? [] : [target.id])),
      ),
    ),
  ];
  return (
    <>
      {unconfirmed && filters.source !== "record" && (
        <p>该学期日期尚未确认，委员会史暂不参与筛选。</p>
      )}
      {years.size ? (
        [...years].map(([year, cards]) => (
          <section key={year} className="chapter-year" aria-label={year}>
            <h3>{year}</h3>
            <ReadingTimeline cards={cards} sequence={sequence} />
          </section>
        ))
      ) : (
        <EmptyState
          variant="editorial"
          eyebrow={
            filters.year || filters.semester || filters.source
              ? "大事年表 · 筛选结果"
              : "大事年表 · 卷帙待续"
          }
          title={
            filters.year || filters.semester || filters.source
              ? "当前筛选条件下暂无史事"
              : "此卷尚无记载"
          }
          description={
            filters.year || filters.semester || filters.source
              ? "调整年份、学期或来源条件后再试。"
              : "本栏目暂无可供阅读的年表记载。"
          }
          {...(!(filters.year || filters.semester || filters.source) && {
            note: "未载之事，亦待执笔。",
            action: (
              <>
                <Link to="/" search={{ view: "zhengshi" }}>
                  浏览正史
                </Link>
                <a href="/submit.html">提交草稿</a>
              </>
            ),
          })}
        />
      )}
    </>
  );
}

function committeeCards(items: Chapter[]): ReadingCard[] {
  return items.flatMap((target) => target.kind === "committee" ? [{ target }] : []);
}

type ChapterReturn = {
  scope: string;
  view: ChapterView;
  sectionKind: Chapter["kind"];
  sectionId: number;
  recordId: number;
  scrollTop: number;
  entered: boolean;
};

export function ReadingSections({ view, search, recordOverlay }: {
  view: ChapterView; search: LegacySearch; recordOverlay: ReactNode;
}) {
  const { snapshot } = useSession();
  const readerScope = `${snapshot.epoch}:${snapshot.status}:${snapshot.identity?.id ?? "guest"}`;
  const chapterRoot = useRef<HTMLDivElement>(null);
  const chapterReturn = useRef<ChapterReturn | null>(null);
  const chapterBookmark = useRef<{
    scope: string; view: ChapterView; kind: Chapter["kind"]; id: number;
  } | null>(null);
  const sectionEntry = useRouterState({ select: (state) => state.location.state.archiveSectionEntry });
  const [filters, setFilters] = useState(allYears);
  const dataQuery = useReadingSections(view, filters);
  const data = currentResult(dataQuery);
  const needsRecords = view === "topics" || (view === "timeline" && filters.source !== "committee_history");
  const recordsQuery = useArchiveCatalogue(needsRecords);
  const rows = currentResult(recordsQuery);
  const records = useMemo(() => new Map(rows?.map((row) => [row.id, row])), [rows]);
  const failure = dataQuery.isError ? dataQuery : needsRecords && recordsQuery.isError ? recordsQuery : null;
  const sectionId = parseRecordId(search.readingId);
  const hasSection = search.reading !== undefined || search.readingId !== undefined;
  const selected = data?.chapters.find((item) => item.kind === search.reading && item.id === sectionId);
  const ready = !!data && (!needsRecords || !!rows);
  const childId = parseRecordId(search.readingRecord);
  const catalogueFetching = recordsQuery.isFetching;
  const catalogueUpdatedAt = recordsQuery.dataUpdatedAt;

  function rememberChapterReturn(event: MouseEvent<HTMLDivElement>) {
    if (!selected || recordOverlay ||
      event.button !== 0 || event.defaultPrevented ||
      event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const from = event.target instanceof Element ? event.target : undefined;
    const card = from?.closest<HTMLAnchorElement>(
      ":is(.chapter-topic-items, .archive-relations) a[data-archive-record-id]",
    );
    const dialog = card?.closest<HTMLDialogElement>("dialog.archive-reader[open]");
    const recordId = parseRecordId(card?.dataset.archiveRecordId);
    if (!dialog || recordId === undefined || !selected.recordIds.includes(recordId)) return;
    chapterReturn.current = {
      scope: readerScope,
      view,
      sectionKind: selected.kind,
      sectionId: selected.id,
      recordId,
      scrollTop: dialog.scrollTop,
      entered: false,
    };
  }

  useLayoutEffect(() => {
    const saved = chapterReturn.current;
    if (!saved) return;
    if (
      readerScope !== saved.scope ||
      view !== saved.view ||
      search.reading !== saved.sectionKind ||
      sectionId !== saved.sectionId
    ) {
      chapterReturn.current = null;
      return;
    }
    if (childId !== undefined) {
      if (childId === saved.recordId) saved.entered = true;
      else chapterReturn.current = null;
      return;
    }
    if (!saved.entered || !ready || failure) return;
    if (!selected || !selected.recordIds.includes(saved.recordId)) {
      chapterReturn.current = null;
      return;
    }
    // The dialog is reopened from the current authorized data. Restore only
    // the offset and the still-available originating link, never old content.
    const card = chapterRoot.current?.querySelector<HTMLAnchorElement>(
      `dialog.archive-reader[open] :is(.chapter-topic-items, .archive-relations) a[data-archive-record-id="${saved.recordId}"]`,
    );
    const dialog = card?.closest<HTMLDialogElement>("dialog");
    if (!card || !dialog) {
      if (selected.kind === "topic" || !catalogueFetching) chapterReturn.current = null;
      return;
    }
    chapterReturn.current = null;
    dialog.scrollTop = saved.scrollTop;
    card.focus({ preventScroll: true });
  }, [
    readerScope,
    view,
    search.reading,
    sectionId,
    childId,
    ready,
    failure,
    selected,
    catalogueFetching,
    catalogueUpdatedAt,
  ]);

  useLayoutEffect(() => {
    if (recordOverlay || !ready || failure) {
      chapterBookmark.current = null;
      return;
    }
    if (hasSection) {
      // List-opened dialogs already have a native focus origin.
      chapterBookmark.current = !sectionEntry && selected
        ? { scope: readerScope, view, kind: selected.kind, id: selected.id }
        : null;
      return;
    }
    const saved = chapterBookmark.current;
    chapterBookmark.current = null;
    if (!saved || saved.scope !== readerScope || view !== saved.view || document.activeElement !== document.body ||
      !data?.chapters.some((item) => item.kind === saved.kind && item.id === saved.id)) return;
    // Use the currently rendered authorized listing, without changing its order.
    const links = chapterRoot.current?.querySelectorAll<HTMLAnchorElement>(
      "a.chapter-card, .chapter-timeline a:not([data-archive-record-id])",
    );
    const origin = Array.from(links ?? []).find((link) => {
      const query = new URLSearchParams(link.search);
      return query.get("reading") === saved.kind && parseRecordId(query.get("readingId")) === saved.id &&
        link.getClientRects().length > 0 && getComputedStyle(link).visibility === "visible";
    });
    origin?.focus();
  }, [view, recordOverlay, ready, failure, hasSection, sectionEntry, selected, readerScope, data]);

  // A standalone timeline bookmark has its own record and version checks.
  // An unrelated catalogue failure still belongs to the timeline UI.
  const independentBookmark = view === "timeline" && !hasSection && !!recordOverlay &&
    !!data && needsRecords && recordsQuery.isError;
  const overlay = hasSection && (!recordOverlay || !selected)
    ? <ChapterReader key={sectionId} item={selected} records={records} />
    : recordOverlay;

  return (
    <div
      className="chapter-section"
      ref={chapterRoot}
      onClickCapture={rememberChapterReturn}
    >
      <h2 tabIndex={view === "timeline" ? -1 : undefined}>{titles[view]}</h2>
      {view === "timeline" && <YearControls apply={setFilters} />}
      {failure ? (
        <ErrorState
          variant="editorial"
          title={
            view === "timeline"
              ? "年表暂时无法加载。"
              : "栏目暂时无法加载，请稍后重试。"
          }
          onRetry={() => {
            void failure.refetch();
          }}
        />
      ) : !ready || !data ? (
        <ChapterPageSkeleton rows={view === "timeline" ? 5 : 3} />
      ) : view === "biographies" ? (
        <BiographyList key={snapshot.epoch} items={data.chapters} />
      ) : view === "topics" ? (
        <TopicList items={data.chapters} records={records} />
      ) : view === "committee" ? (
        data.chapters.length ? (
          <ReadingTimeline cards={committeeCards(data.chapters)} />
        ) : (
          <EmptyState
            variant="editorial"
            eyebrow="委员会史 · 卷帙待续"
            title="此卷尚无记载"
            description="本栏目暂无可供阅读的委员会史。"
            note="未载之事，亦待执笔。"
            action={
              <>
                <Link to="/" search={{ view: "zhengshi" }}>
                  浏览正史
                </Link>
                <a href="/submit.html">提交草稿</a>
              </>
            }
          />
        )
      ) : (
        <Chronology
          items={data.chapters}
          events={data.events}
          filters={filters}
          records={records}
        />
      )}
      {((ready && !failure) || independentBookmark) && overlay}
    </div>
  );
}
