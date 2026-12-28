import { useMemo, useState, type FocusEvent, type PointerEvent } from "react";
import { EmptyState, ErrorState } from "@/components/ui/states";
import { ArchiveStatsSkeleton } from "@/components/ui/page-skeletons";
import { currentResult, type ArchiveRecord } from "./data";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import type { ArchivePerson } from "./archive-people-data";
import { dateKey } from "./model";
import { usePublicArchiveData } from "./public-insights";
import { characterMatcher } from "./record-matches";
import "./archive-insights.css";

import { Button } from "@/components/ui/button";

const tabs = [
  ["characters", "人物榜"], ["length", "字数分布"], ["timeline", "时间分布"],
] as const;
type Mode = (typeof tabs)[number][0];
type DataRow = { key: string | number; label: string; quantity: number; summary: string };

function rank(records: ArchiveRecord[], people: ArchivePerson[]): DataRow[] {
  const counts = new Map(people.map((person) => [person.id, 0]));
  for (const record of records) {
    const matches = characterMatcher(record);
    for (const person of people) {
      if (matches(person)) counts.set(person.id, (counts.get(person.id) ?? 0) + 1);
    }
  }
  return people.map((person) => {
    const quantity = counts.get(person.id) ?? 0;
    return { key: person.id, label: person.name, quantity, summary: `${person.name}：${quantity} 条` };
  }).sort((a, b) => b.quantity - a.quantity).slice(0, 15);
}

function lengthByTerm(records: ArchiveRecord[]): DataRow[] {
  const grades = new Map<string, { count: number; length: number }>();
  for (const record of records) {
    const grade = record.grade || "其他";
    const bucket = grades.get(grade) ?? { count: 0, length: 0 };
    bucket.count += 1;
    bucket.length += (record.content ?? "").length;
    grades.set(grade, bucket);
  }
  return [...grades].sort(([a], [b]) => a.localeCompare(b)).map(([grade, bucket]) => {
    const quantity = Math.round(bucket.length / bucket.count);
    return { key: grade, label: grade, quantity, summary: `${grade}：${bucket.count} 条，平均 ${quantity} 字` };
  });
}

function datesByMonth(records: ArchiveRecord[]): DataRow[] {
  const months = new Map<string, number>();
  for (const record of records) {
    const raw = dateKey(record.date ?? "");
    if (raw === undefined) continue;
    const month = `${Math.floor(raw / 10_000)}-${String(Math.floor(raw / 100) % 100).padStart(2, "0")}`;
    months.set(month, (months.get(month) ?? 0) + 1);
  }
  return [...months].sort(([a], [b]) => a.localeCompare(b)).map(([month, quantity]) => ({
    key: month, label: month, quantity, summary: `${month}：${quantity} 条`,
  }));
}

type PlotPoint = { x: number; y: number };
const timelineTension = 0.3;
const timelineBaseline = 86;

function timelineCurve(points: readonly PlotPoint[]) {
  const first = points[0];
  const last = points[points.length - 1];
  if (!first || !last) return { path: "", area: "" };
  // Estimate a tangent from the surrounding samples. Divide its handles in
  // proportion to the neighboring distance, like the legacy .3-tension line.
  const handles = points.map((point, i) => {
    const previous = points[i - 1] ?? point;
    const next = points[i + 1] ?? point;
    const before = Math.hypot(point.x - previous.x, point.y - previous.y);
    const after = Math.hypot(next.x - point.x, next.y - point.y);
    const scale = timelineTension / (before + after || 1);
    const at = (distance: number) => ({
      x: point.x + (next.x - previous.x) * distance * scale,
      y: point.y + (next.y - previous.y) * distance * scale,
    });
    return { incoming: at(-before), outgoing: at(after) };
  });
  const clamp = (value: number, a: number, b: number) => Math.min(Math.max(a, b), Math.max(Math.min(a, b), value));
  const path = points.slice(1).reduce((line, point, i) => {
    const previous = points[i]!;
    // Keep displayed values between these two samples, including sharp peaks.
    const control = (handle: PlotPoint) =>
      `${clamp(handle.x, previous.x, point.x)},${clamp(handle.y, previous.y, point.y)}`;
    return `${line} C ${control(handles[i]!.outgoing)} ${control(handles[i + 1]!.incoming)} ${point.x},${point.y}`;
  }, `M ${first.x},${first.y}`);
  return { path, area: `${path} L ${last.x},${timelineBaseline} L ${first.x},${timelineBaseline} Z` };
}

function StatPlot({ rows, mode }: { rows: DataRow[]; mode: Mode }) {
  const [activeKey, setActiveKey] = useState<DataRow["key"] | null>(null);
  const active = rows.find((row) => row.key === activeKey);
  const maximum = Math.max(1, ...rows.map((row) => row.quantity));
  const axisWidth = `${String(maximum).length + 1}ch`;

  function datum(row: DataRow) {
    const read = () => setActiveKey(row.key);
    return {
      type: "button" as const,
      "aria-label": row.summary,
      "data-active": row.key === activeKey || undefined,
      // A scroll or a layout shift can fire pointerenter under a stationary
      // mouse. Only actual mouse movement should replace the focused reading.
      onPointerMove: (event: PointerEvent<HTMLButtonElement>) => {
        if (event.pointerType === "mouse") read();
      },
      onFocus: ({ currentTarget }: FocusEvent<HTMLButtonElement>) => {
        read();
        const scroller = currentTarget.closest<HTMLElement>(".archive-stat-scroll");
        if (!scroller) return;
        const innerLeft = scroller.getBoundingClientRect().left + scroller.clientLeft;
        const innerRight = innerLeft + scroller.clientWidth;
        const point = currentTarget.getBoundingClientRect();
        if (point.left < innerLeft) scroller.scrollLeft -= Math.ceil(innerLeft - point.left);
        else if (point.right > innerRight) scroller.scrollLeft += Math.ceil(point.right - innerRight);
      },
      onClick: read,
    };
  }

  const points = mode === "timeline" ? rows.map((row, index) => ({
    row,
    x: (index + 0.5) * 100 / rows.length,
    y: timelineBaseline - row.quantity * 72 / maximum,
  })) : [];
  const { path, area } = timelineCurve(points);

  return (
    <div className="archive-stat-chart">
      <p className="archive-stat-readout" role="status" aria-atomic="true">{active?.summary}</p>
      {mode === "characters" ? (
        <div className="archive-stat-bars">
          {rows.map((row) => (
            <Button variant="unstyled" className="archive-stat-bar archive-stat-datum" key={row.key} {...datum(row)}>
              <span>{row.label}</span>
              <span aria-hidden="true" className="archive-stat-track"><span style={{ width: `${row.quantity * 100 / maximum}%` }} /></span>
              <span aria-hidden="true">{row.quantity}</span>
            </Button>
          ))}
        </div>
      ) : (
        <div className="archive-stat-scroll">
          {mode === "length" ? (
            <div className="archive-stat-columns" style={{ gridTemplateColumns: `repeat(${rows.length}, minmax(3rem, 1fr))` }}>
              {rows.map((row) => (
                <Button variant="unstyled" className="archive-stat-column archive-stat-datum" key={row.key} {...datum(row)}>
                  <span aria-hidden="true" className="archive-stat-column-track"><span style={{ height: `${row.quantity * 100 / maximum}%` }} /></span>
                  <span>{row.label}</span>
                </Button>
              ))}
            </div>
          ) : (
            <div className="archive-stat-line" style={{ minWidth: `calc(${rows.length * 3.85}rem + ${axisWidth})`, paddingInlineStart: axisWidth }}>
              <div className="archive-stat-line-plot">
                <svg aria-hidden="true" viewBox="0 0 100 100" preserveAspectRatio="none">
                  <line x1="0" x2="100" y1="86" y2="86" className="archive-stat-axis" />
                  <path d={area} className="archive-stat-area" />
                  <path d={path} className="archive-stat-series" />
                </svg>
                <span className="archive-stat-y-label" aria-hidden="true" style={{ top: "14%" }}>{maximum}</span>
                <span className="archive-stat-y-label" aria-hidden="true" style={{ top: "86%" }}>0</span>
                {points.map(({ row, x, y }) => (
                  <Button variant="unstyled" key={row.key} className="archive-stat-point archive-stat-datum"
                    style={{ left: `${x}%`, top: `${y}%` }} {...datum(row)} />
                ))}
              </div>
              <div className="archive-stat-months" aria-hidden="true">
                {points.map(({ row, x }) => <span key={row.key} style={{ left: `${x}%` }}>{row.label}</span>)}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export function ArchiveStats() {
  const query = usePublicArchiveData("stats");
  const data = currentResult(query);
  const [mode, setMode] = useState<Mode>("characters");
  const rowsByMode = useMemo(() => {
    if (!data?.records.length) return { characters: [], length: [], timeline: [] };
    return {
      characters: rank(data.records, data.people),
      length: lengthByTerm(data.records),
      timeline: datesByMonth(data.records),
    };
  }, [data]);
  return (
    <section className="archive-stats" aria-label="班史统计">
      <h2>班史统计</h2>
      <p>统计对象仅含公开的正史、外史与戏史。</p>
      <Tabs
        value={mode}
        onValueChange={(value) => setMode(value as Mode)}
        ariaLabel="统计类型"
      >
        <TabsList className="archive-stat-tabs">
          {tabs.map(([key, label]) => (
            <TabsTrigger key={key} value={key}>
              {label}
            </TabsTrigger>
          ))}
        </TabsList>
        {query.isError ? (
          <ErrorState
            variant="editorial"
            title="统计加载失败"
            onRetry={() => {
              void query.refetch();
            }}
          />
        ) : !data ? (
          <ArchiveStatsSkeleton />
        ) : (
          tabs.map(([key]) => {
            const rows = rowsByMode[key];
            return (
              <TabsContent key={key} value={key}>
                {!rows.length ? (
                  <EmptyState title="暂无统计数据" />
                ) : (
                  <>
                    <StatPlot rows={rows} mode={key} />
                    <section
                      className="archive-stat-summary"
                      aria-label="统计文字摘要"
                    >
                      <ul>
                        {rows.map((row) => (
                          <li key={row.key}>{row.summary}</li>
                        ))}
                      </ul>
                    </section>
                  </>
                )}
              </TabsContent>
            );
          })
        )}
      </Tabs>
    </section>
  );
}
