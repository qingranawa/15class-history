import { Link } from "@tanstack/react-router";
import { useEffect, useMemo, useRef, useState, type Dispatch, type SetStateAction } from "react";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { EmptyState, ErrorState, LoadingState } from "@/components/ui/states";
import {
  currentResult, useArchiveCatalogue, type ArchiveRecord,
} from "./data";
import { useArchivePeople } from "./archive-people-data";
import { withoutRecordReader } from "./model";
import { defaultFilter, findRecords, resultSnippet, searchModes, type SearchFilter } from "./search-records";
import "./archive-search.css";

import { Input, Select } from "@/components/ui/controls";

const typeLabels = { zhengshi: "正史", waishi: "外史", xishi: "戏史" };

function Highlight({ text, pattern }: { text: string; pattern: RegExp | null }) {
  if (!pattern) return <>{text}</>;
  return <>{text.split(pattern).map((part, index) =>
    index % 2 ? <mark key={index}>{part}</mark> : part)}</>;
}

function SearchResults({ rows, keyword }: { rows: ArchiveRecord[]; keyword: string }) {
  const pattern = keyword ? new RegExp(`(${keyword.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")})`, "gi") : null;
  return (
    <>
      <p className="archive-search-count" role="status">
        {rows.length ? `共找到 ${rows.length} 条结果` : "未找到匹配记录"}
      </p>
      {rows.length > 0 && (
        <ul className="archive-hits" aria-label="搜索结果">
          {rows.map((row) => {
            const preview = resultSnippet(row, keyword);
            return (
              <li key={row.id}>
                <Link
                  to="/" preload={false} resetScroll={false}
                  search={(previous) => ({ ...withoutRecordReader(previous), readingRecord: row.id })}
                  state={{ archiveReaderEntry: row.id }}
                >
                  <strong><Highlight text={row.title} pattern={pattern} /></strong>
                  <span className="archive-hit-meta">{typeLabels[row.type]}{row.grade && ` · ${row.grade}`}</span>
                  {preview && <span className="archive-hit-preview"><Highlight text={preview} pattern={pattern} /></span>}
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
}

export function ArchiveSearch({ close, value, setValue, keyword, setKeyword, savedFilter, setFilter }: {
  close: () => void;
  value: string;
  setValue: (value: string) => void;
  keyword: string | null;
  setKeyword: (keyword: string | null) => void;
  savedFilter: SearchFilter | null;
  setFilter: Dispatch<SetStateAction<SearchFilter | null>>;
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
  const choices = useMemo(() =>
    [...(people ?? [])].sort((a, b) => a.name.localeCompare(b.name, "zh-CN")), [people]);
  const grades = useMemo(() =>
    [...new Set(records?.map((row) => row.grade).filter(Boolean) ?? [])].sort(), [records]);
  const reversed = filter.mode === "date" && filter.end !== "" && filter.start > filter.end;

  useEffect(() => { input.current?.focus(); }, []);
  useEffect(() => {
    if (composing || value.trim() === (keyword ?? "")) return;
    const timer = window.setTimeout(() => setKeyword(value.trim()), 250);
    return () => window.clearTimeout(timer);
  }, [composing, value, keyword, setKeyword]);

  function clear() {
    setValue("");
    setKeyword(null);
    setFilter(null);
    input.current?.focus();
  }
  function apply(next: Partial<SearchFilter>) {
    setFilter((current) => ({ ...(current ?? defaultFilter), ...next }));
    setKeyword(value.trim());
  }

  const results = useMemo(() => {
    if (keyword === null || !records || reversed || (byPerson && !people)) return;
    return findRecords(records, people ?? [], keyword, filter);
  }, [keyword, records, filter, people, byPerson, reversed]);

  return (
    <Dialog
      open title="史海钩沉" description="搜索全部正史、外史与戏史；可按人物、时间或学期筛选。"
      onOpenChange={(open) => { if (!open) close(); }}
    >
      <form
        role="search" className="archive-search-form"
        onSubmit={(event) => {
          event.preventDefault();
          if (!composing) setKeyword(value.trim());
        }}
      >
        <div className="archive-search-bar">
          <Input
            ref={input} type="search" autoComplete="off" aria-label="搜索史事关键词"
            placeholder="输入关键词..." value={value}
            onKeyDown={(event) => {
              if (event.key === "Escape" && !composing) { event.preventDefault(); close(); }
            }}
            onCompositionStart={() => setComposing(true)}
            onCompositionEnd={() => setComposing(false)}
            onChange={(event) => setValue(event.currentTarget.value)}
          />
          <Button type="submit">搜索</Button>
          <Button type="button" variant="outline" onClick={clear}>清除</Button>
        </div>
        <div className="archive-search-modes" role="group" aria-label="筛选条件">
          {searchModes.map(([mode, label]) => (
            <Button
              type="button" key={mode} size="sm" aria-pressed={mode === filter.mode}
              variant={mode === filter.mode ? "default" : "outline"}
              onClick={() => {
                if (mode !== filter.mode) setFilter({ ...defaultFilter, mode });
              }}
            >
              {label}
            </Button>
          ))}
        </div>
        {byPerson && (
          <Select
            aria-label="筛选人物" value={filter.personId} disabled={!people}
            onChange={(event) => apply({ personId: event.currentTarget.value })}
          >
            <option value="">选择人物</option>
            {choices.map((person) => (
              <option key={person.id} value={person.id}>
                {person.name}{person.nicknames?.length ? `（${person.nicknames.join("/")}）` : ""}
              </option>
            ))}
          </Select>
        )}
        {filter.mode === "grade" && (
          <Select
            aria-label="筛选学期" value={filter.grade} disabled={!records}
            onChange={(event) => apply({ grade: event.currentTarget.value })}
          >
            <option value="">选择年级</option>
            {grades.map((grade) => <option key={grade} value={grade}>{grade}</option>)}
          </Select>
        )}
        {filter.mode === "date" && (
          <div className="archive-search-dates" role="group" aria-label="日期范围">
            <Input
              type="date" aria-label="开始日期" aria-invalid={reversed} value={filter.start}
              onChange={(event) => apply({ start: event.currentTarget.value })}
            />
            <span>至</span>
            <Input
              type="date" aria-label="结束日期" aria-invalid={reversed} value={filter.end}
              onChange={(event) => apply({ end: event.currentTarget.value })}
            />
            <Button
              type="button" variant="ghost" aria-label="清除日期"
              onClick={() => apply({ start: "", end: "" })}
            >
              清除
            </Button>
          </div>
        )}
      </form>
      <div className="archive-search-results">
        {catalogue.isError ? (
          <ErrorState title="史事加载失败" onRetry={() => { void catalogue.refetch(); }} />
        ) : byPerson && peopleQuery.isError ? (
          <ErrorState title="人物加载失败" onRetry={() => { void peopleQuery.refetch(); }} />
        ) : !records || (byPerson && !people) ? (
          <LoadingState label="正在加载搜索资料" />
        ) : reversed ? (
          <p role="alert">开始日期不能晚于结束日期。</p>
        ) : !records.length ? (
          <EmptyState
            title={filter.mode === "all" ? "未寻得相关史事" : "当前筛选条件下暂无史事"}
            description={filter.mode === "all" ? "试试更换关键词，或浏览全部史事。" : "调整筛选条件后再试。"}
          />
        ) : results ? (
          <SearchResults rows={results} keyword={keyword ?? ""} />
        ) : (
          <p className="archive-search-hint">可搜索 {records.length} 条史事，输入关键词或选择筛选条件。</p>
        )}
      </div>
    </Dialog>
  );
}
