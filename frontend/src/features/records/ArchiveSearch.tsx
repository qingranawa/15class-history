import { Link } from "react-router";
import { useArchiveHref } from "./records-navigation";
import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type Dispatch,
  type SetStateAction,
} from "react";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { EmptyState, ErrorState, Skeleton } from "@/components/ui/states";
import {
  currentResult, useArchiveCatalogue, type ArchiveRecord,
} from "./data";
import { useArchivePeople } from "./archive-people-data";
import { calendarDateLabel, withoutRecordReader } from "./model";
import { defaultFilter, findRecords, resultSnippet, type SearchFilter } from "./search-records";
import { SearchModeSelector } from "./SearchModeSelector";
import "./archive-search.css";

import { Input } from "@/components/ui/controls";
import { FieldSelect } from "@/components/ui/select";

function SearchSkeleton() {
  return (
    <div
      className="archive-search-skeleton"
      role="status"
      aria-label="正在加载搜索资料"
      aria-busy="true"
    >
      <Skeleton className="archive-search-skeleton__count" />
      {Array.from({ length: 3 }, (_, index) => (
        <article key={index}>
          <Skeleton className="archive-search-skeleton__title" />
          <Skeleton className="archive-search-skeleton__meta" />
          <Skeleton />
          <Skeleton className="archive-search-skeleton__line--short" />
        </article>
      ))}
    </div>
  );
}

const typeLabels = { zhengshi: "正史", waishi: "外史", xishi: "戏史" };

function Highlight({ text, pattern }: { text: string; pattern: RegExp | null }) {
  if (!pattern) return <>{text}</>;
  return <>{text.split(pattern).map((part, index) =>
    index % 2 ? <mark key={index}>{part}</mark> : part)}</>;
}

function SearchResults({
  rows,
  keyword,
  onResultNavigate,
}: {
  rows: ArchiveRecord[];
  keyword: string;
  onResultNavigate: () => void;
}) {
  const href = useArchiveHref();
  const pattern = keyword
    ? new RegExp(`(${keyword.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")})`, "gi")
    : null;
  return (
    <>
      <p className="archive-search-count" role="status">
        {rows.length ? `共找到 ${rows.length} 条结果` : "未找到匹配记录"}
      </p>
      {rows.length > 0 && (
        <ul
          className="archive-hits"
          aria-label="搜索结果"
          onKeyDown={(event) => {
            if (!(
              event.key === "ArrowDown" ||
              event.key === "ArrowUp" ||
              event.key === "Home" ||
              event.key === "End"
            ))
              return;
            const links = Array.from(
              event.currentTarget.querySelectorAll<HTMLAnchorElement>(
                "a[href]",
              ),
            );
            const index = links.indexOf(
              document.activeElement as HTMLAnchorElement,
            );
            const targetIndex =
              event.key === "Home"
                ? 0
                : event.key === "End"
                  ? links.length - 1
                  : event.key === "ArrowDown"
                    ? Math.min(links.length - 1, index + 1)
                    : Math.max(0, index < 0 ? 0 : index - 1);
            if (!links.length) return;
            event.preventDefault();
            links[targetIndex]?.focus();
          }}
        >
          {rows.map((row, index) => {
            const preview = resultSnippet(row, keyword);
            const previousId = rows[index - 1]?.id;
            const nextId = rows[index + 1]?.id;
            return (
              <li key={row.id}>
                <Link
                  id={`archive-search-result-${row.id}`}
                  to={href((previous) => ({
                    ...withoutRecordReader(previous),
                    readingRecord: row.id,
                  }))}
                  preventScrollReset
                  onClick={onResultNavigate}
                  state={{
                    archiveReaderEntry: row.id,
                    archiveReaderNeighbors: {
                      sequence: rows.map(({ id }) => id),
                      ...(previousId ? { previousId } : {}),
                      ...(nextId ? { nextId } : {}),
                    },
                  }}
                >
                  <strong>
                    <Highlight text={row.title} pattern={pattern} />
                  </strong>
                  <span className="archive-hit-meta">
                    {calendarDateLabel(row.date ?? "")}
                    {row.date && " · "}
                    {typeLabels[row.type]}
                    {row.grade && ` · ${row.grade}`}
                  </span>
                  {preview && (
                    <span className="archive-hit-preview">
                      <Highlight text={preview} pattern={pattern} />
                    </span>
                  )}
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
}

export function ArchiveSearch({
  close,
  value,
  setValue,
  keyword,
  setKeyword,
  savedFilter,
  setFilter,
  onResultNavigate,
  restoreListScroll,
  restoreDialogScroll,
  onRestored,
}: {
  close: () => void;
  value: string;
  setValue: (value: string) => void;
  keyword: string | null;
  setKeyword: (keyword: string | null) => void;
  savedFilter: SearchFilter | null;
  setFilter: Dispatch<SetStateAction<SearchFilter | null>>;
  onResultNavigate: () => void;
  restoreListScroll?: number;
  restoreDialogScroll?: number;
  onRestored: () => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [composing, setComposing] = useState(false);
  const filter = savedFilter ?? defaultFilter;
  const byPerson = filter.mode === "character";
  // Other archive surfaces may still observe these queries while search is closed.
  const catalogue = useArchiveCatalogue(true, true);
  const peopleQuery = useArchivePeople(byPerson, true);
  const records = currentResult(catalogue);
  const people = byPerson ? currentResult(peopleQuery) : undefined;
  const choices = useMemo(
    () =>
      [...(people ?? [])].sort((a, b) => a.name.localeCompare(b.name, "zh-CN")),
    [people],
  );
  const grades = useMemo(
    () =>
      [
        ...new Set(records?.map((row) => row.grade).filter(Boolean) ?? []),
      ].sort(),
    [records],
  );
  const reversed =
    filter.mode === "date" && filter.end !== "" && filter.start > filter.end;

  useEffect(() => {
    input.current?.focus();
  }, []);
  useEffect(() => {
    if (composing || value.trim() === (keyword ?? "")) return;
    const timer = window.setTimeout(() => setKeyword(value.trim()), 250);
    return () => window.clearTimeout(timer);
  }, [composing, value, keyword, setKeyword]);

  function resetFilters() {
    setFilter(null);
    setKeyword(value.trim() || null);
  }
  function apply(next: Partial<SearchFilter>) {
    setFilter((current) => ({ ...(current ?? defaultFilter), ...next }));
    setKeyword(value.trim());
  }

  const results = useMemo(() => {
    if (keyword === null || !records || reversed || (byPerson && !people))
      return;
    return findRecords(records, people ?? [], keyword, filter);
  }, [keyword, records, filter, people, byPerson, reversed]);

  useLayoutEffect(() => {
    if (restoreListScroll === undefined && restoreDialogScroll === undefined)
      return;
    const dialog = document.querySelector<HTMLDialogElement>(
      "dialog.ui-dialog:has(.archive-search-form)",
    );
    const list = dialog?.querySelector<HTMLElement>(".archive-hits");
    if (!dialog || results === undefined) return;
    if (restoreDialogScroll !== undefined)
      dialog.scrollTop = restoreDialogScroll;
    if (list && restoreListScroll !== undefined)
      list.scrollTop = restoreListScroll;
    onRestored();
  }, [results, restoreListScroll, restoreDialogScroll, onRestored]);

  return (
    <Dialog
      open
      title="史海钩沉"
      description="搜索全部正史、外史与戏史；可按人物、时间或学期筛选。"
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <form
        role="search"
        className="archive-search-form"
        onSubmit={(event) => {
          event.preventDefault();
          if (!composing) setKeyword(value.trim());
        }}
      >
        <div className="archive-search-bar">
          <Input
            ref={input}
            type="search"
            autoComplete="off"
            aria-label="搜索史事关键词"
            placeholder="输入关键词..."
            value={value}
            onKeyDown={(event) => {
              if (event.key === "Escape" && !composing) {
                event.preventDefault();
                close();
              }
              if (event.key === "ArrowDown" && !composing) {
                const first = document.querySelector<HTMLAnchorElement>(
                  ".archive-hits a[href]",
                );
                if (first) {
                  event.preventDefault();
                  first.focus();
                }
              }
            }}
            onCompositionStart={() => setComposing(true)}
            onCompositionEnd={() => setComposing(false)}
            onChange={(event) => setValue(event.currentTarget.value)}
          />
          <Button type="submit">搜索</Button>
          <Button type="button" variant="outline" onClick={resetFilters}>
            重置筛选
          </Button>
        </div>
        <SearchModeSelector
          value={filter.mode}
          onChange={(mode) => setFilter({ ...defaultFilter, mode })}
        />
        {byPerson && (
          <FieldSelect
            label="筛选人物"
            value={filter.personId}
            disabled={!people}
            onChange={(personId) => apply({ personId })}
            options={[
              ["", "选择人物"],
              ...choices.map(
                (person) =>
                  [
                    String(person.id),
                    person.name +
                      (person.nicknames?.length
                        ? `（${person.nicknames.join("/")}）`
                        : ""),
                  ] as const,
              ),
            ]}
          />
        )}
        {filter.mode === "grade" && (
          <FieldSelect
            label="筛选学期"
            value={filter.grade}
            disabled={!records}
            onChange={(grade) => apply({ grade })}
            options={[
              ["", "选择年级"],
              ...grades.map((grade) => [grade, grade] as const),
            ]}
          />
        )}
        {filter.mode === "date" && (
          <div
            className="archive-search-dates"
            role="group"
            aria-label="日期范围"
          >
            <Input
              type="date"
              aria-label="开始日期"
              aria-invalid={reversed}
              value={filter.start}
              onChange={(event) => apply({ start: event.currentTarget.value })}
            />
            <span>至</span>
            <Input
              type="date"
              aria-label="结束日期"
              aria-invalid={reversed}
              value={filter.end}
              onChange={(event) => apply({ end: event.currentTarget.value })}
            />
            <Button
              type="button"
              variant="ghost"
              aria-label="清除日期"
              onClick={() => apply({ start: "", end: "" })}
            >
              清除
            </Button>
          </div>
        )}
      </form>
      <div className="archive-search-results">
        {catalogue.isError ? (
          <ErrorState
            title="史事加载失败"
            onRetry={() => {
              void catalogue.refetch();
            }}
          />
        ) : byPerson && peopleQuery.isError ? (
          <ErrorState
            title="人物加载失败"
            onRetry={() => {
              void peopleQuery.refetch();
            }}
          />
        ) : !records || (byPerson && !people) ? (
          <SearchSkeleton />
        ) : reversed ? (
          <p role="alert">开始日期不能晚于结束日期。</p>
        ) : !records.length ? (
          <EmptyState
            title={
              filter.mode === "all"
                ? "未寻得相关史事"
                : "当前筛选条件下暂无史事"
            }
            description={
              filter.mode === "all"
                ? "试试更换关键词，或浏览全部史事。"
                : "调整筛选条件后再试。"
            }
          />
        ) : results ? (
          <SearchResults
            rows={results}
            keyword={keyword ?? ""}
            onResultNavigate={onResultNavigate}
          />
        ) : (
          <p className="archive-search-hint">
            可搜索 {records.length} 条史事，输入关键词或选择筛选条件。
          </p>
        )}
      </div>
    </Dialog>
  );
}
