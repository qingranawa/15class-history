import { Link } from "react-router";
import { useArchiveHref } from "./records-navigation";
import { searchableText } from "./record-projection";
import { useState } from "react";
import { Dialog } from "@/components/ui/dialog";
import { LoadingState, ErrorState } from "@/components/ui/states";
import { currentResult, useArchiveCatalogue } from "./data";
import { useArchivePeople } from "./archive-people-data";
import { calendarDateLabel, dateKey, withoutRecordReader } from "./model";
import { defaultFilter, findRecords, type SearchFilter } from "./search-records";
import { RecordText } from "./RecordText";
import "./archive-parity.css";

import { Input } from "@/components/ui/controls";
import { FieldSelect } from "@/components/ui/select";
import { SearchModeSelector } from "./SearchModeSelector";
import { Shuffle } from "lucide-react";

import { Button } from "@/components/ui/button";

export function RandomDialog({ close, savedFilter, setFilter }: {
  close: () => void; savedFilter: SearchFilter | null; setFilter: (value: SearchFilter) => void;
}) {
  const href = useArchiveHref();
  const filter = savedFilter ?? defaultFilter;
  const [picked, setPicked] = useState<number>();
  const [status, setStatus] = useState("");
  const recordsQuery = useArchiveCatalogue();
  const peopleQuery = useArchivePeople(filter.mode === "character");
  const rows = currentResult(recordsQuery);
  const people = currentResult(peopleQuery);
  const available = !!rows && (filter.mode !== "character" || !!people);
  const failure = recordsQuery.isError ? recordsQuery : filter.mode === "character" && peopleQuery.isError ? peopleQuery : undefined;
  const record = available ? rows?.find(({ id }) => id === picked) : undefined;
  const content = record && searchableText(record);

  function change(next: typeof filter) {
    setPicked(undefined); setStatus(""); setFilter(next);
  }

  function draw() {
    if (!rows || !available) return;
    setPicked(undefined);
    if (filter.mode === "character" && !filter.personId) { setStatus("请选择人物。"); return; }
    if (filter.mode === "grade" && !filter.grade) { setStatus("请选择学期。"); return; }
    if (filter.mode === "date") {
      const start = dateKey(filter.start), end = dateKey(filter.end);
      if (start === undefined || end === undefined || start > end) { setStatus("请选择有效的完整时间段。"); return; }
    }
    const pool = findRecords(rows, people ?? [], "", filter);
    const result = pool[Math.floor(Math.random() * pool.length)];
    setStatus(result ? "" : "无符合条件的记录");
    setPicked(result?.id);
  }

  return (
    <Dialog
      open
      title="随机品读"
      onOpenChange={(value) => {
        if (!value) close();
      }}
    >
      <SearchModeSelector
        value={filter.mode}
        onChange={(mode) => change({ ...defaultFilter, mode })}
      />
      <div className="archive-parity-actions">
        {filter.mode === "character" && (
          <FieldSelect
            label="随机品读人物"
            value={filter.personId}
            onChange={(personId) => change({ ...filter, personId })}
            options={[
              ["", "选择人物"],
              ...[...(people ?? [])]
                .sort((a, b) => a.name.localeCompare(b.name, "zh-CN"))
                .map((person) => [String(person.id), person.name] as const),
            ]}
          />
        )}
        {filter.mode === "date" && (
          <>
            <Input
              type="date"
              aria-label="随机品读开始日期"
              value={filter.start}
              onChange={(event) =>
                change({ ...filter, start: event.target.value })
              }
            />
            <Input
              type="date"
              aria-label="随机品读结束日期"
              value={filter.end}
              onChange={(event) =>
                change({ ...filter, end: event.target.value })
              }
            />
            <Button
              variant="unstyled"
              className="archive-parity-button"
              type="button"
              onClick={() => change({ ...filter, start: "", end: "" })}
            >
              清除
            </Button>
          </>
        )}
        {filter.mode === "grade" && (
          <FieldSelect
            label="随机品读学期"
            value={filter.grade}
            onChange={(grade) => change({ ...filter, grade })}
            options={[
              ["", "选择学期"],
              ...[
                ...new Set(
                  (rows ?? []).map((row) => row.grade).filter(Boolean),
                ),
              ].map((grade) => [grade, grade] as const),
            ]}
          />
        )}
        <Button type="button" disabled={!available} onClick={draw}>
          <Shuffle size={16} />
          摇一签
        </Button>
      </div>
      {failure ? (
        <ErrorState
          title="随机品读加载失败"
          onRetry={() => {
            void failure.refetch();
          }}
        />
      ) : !available ? (
        <LoadingState label="正在加载可阅读史事" />
      ) : (
        <p role="status">{status}</p>
      )}
      {record && content && (
        <article className="archive-parity-result">
          <h3>{record.title}</h3>
          <p>{calendarDateLabel(record.date ?? "")}</p>
          {content.content && <RecordText value={content.content} />}
          {content.honorific && <p>{content.honorific}</p>}
          <Link
            to={href((previous) => ({
              ...withoutRecordReader(previous),
              readingRecord: record.id,
            }))}
            preventScrollReset
            state={{ archiveReaderEntry: record.id }}
            onClick={close}
          >
            阅读全文 →
          </Link>
        </article>
      )}
    </Dialog>
  );
}
