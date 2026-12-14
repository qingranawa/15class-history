import { useMemo, useState } from "react";
import { EmptyState, ErrorState, LoadingState } from "@/components/ui/states";
import { currentResult, type ArchiveRecord } from "./data";
import type { ArchivePerson } from "./archive-people-data";
import { dateKey } from "./model";
import { usePublicArchiveData } from "./public-insights";
import { characterMatcher } from "./record-matches";
import "./archive-insights.css";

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

function Bars({ rows }: { rows: DataRow[] }) {
  const maximum = Math.max(1, ...rows.map((row) => row.quantity));
  return (
    <div className="archive-stat-bars" aria-hidden="true">
      {rows.map((row) => (
        <div className="archive-stat-bar" key={row.key}>
          <span>{row.label}</span>
          <span className="archive-stat-track"><span style={{ width: `${row.quantity * 100 / maximum}%` }} /></span>
          <span>{row.quantity}</span>
        </div>
      ))}
    </div>
  );
}

function TimelineChart({ rows }: { rows: DataRow[] }) {
  const width = 640, height = 232;
  const startX = 54, endX = 610, baseline = 196, heightRange = 162;
  const maximum = Math.max(1, ...rows.map((row) => row.quantity));
  const points = rows.map((row, index) => ({
    x: rows.length === 1 ? (startX + endX) / 2 : startX + index * ((endX - startX) / (rows.length - 1)),
    y: baseline - row.quantity * heightRange / maximum,
  }));
  const first = points[0]!; const last = points[points.length - 1]!;
  const path = points.map(({ x, y }) => `${x},${y}`).join(" ");
  const labels = new Map([[0, rows[0]?.label ?? ""], [rows.length - 1, rows[rows.length - 1]?.label ?? ""]]);
  return (
    <svg aria-hidden="true" className="archive-stat-line" viewBox={`0 0 ${width} ${height}`}>
      <line x1={startX} y1={baseline} x2={endX} y2={baseline} className="archive-stat-axis" />
      <text x={startX - 6} y={baseline} textAnchor="end">0</text>
      <text x={startX - 6} y={baseline - heightRange + 5} textAnchor="end">{maximum}</text>
      <polygon points={`${first.x},${baseline} ${path} ${last.x},${baseline}`} className="archive-stat-area" />
      <polyline points={path} className="archive-stat-series" />
      {points.map(({ x, y }, index) => (
        <g key={rows[index]?.key}>
          <circle cx={x} cy={y} r={4} className="archive-stat-dot" />
          {labels.has(index) && <text x={x} y={222} textAnchor={index === 0 ? "start" : "end"}>{labels.get(index)}</text>}
        </g>
      ))}
    </svg>
  );
}

export function ArchiveStats() {
  const query = usePublicArchiveData("stats");
  const data = currentResult(query);
  const [mode, setMode] = useState<Mode>("characters");
  const rows = useMemo(() => !data?.records.length ? [] : mode === "characters"
    ? rank(data.records, data.people) : mode === "length"
      ? lengthByTerm(data.records) : datesByMonth(data.records), [data, mode]);
  return (
    <section className="archive-stats" aria-label="班史统计">
      <h2>班史统计</h2>
      <p>统计对象仅含公开的正史、外史与戏史。</p>
      <div role="group" aria-label="统计类型" className="archive-stat-tabs">
        {tabs.map(([key, label]) => (
          <button key={key} aria-pressed={mode === key} onClick={() => setMode(key)} type="button">{label}</button>
        ))}
      </div>
      {query.isError ? <ErrorState title="统计加载失败" onRetry={() => { void query.refetch(); }} />
        : !data ? <LoadingState label="正在统计公开史事" />
          : !rows.length ? <EmptyState title="暂无统计数据" />
            : <>
              {mode === "timeline" ? <TimelineChart rows={rows} /> : <Bars rows={rows} />}
              <section className="archive-stat-summary" aria-label="统计文字摘要">
                <ul>{rows.map((row) => <li key={row.key}>{row.summary}</li>)}</ul>
              </section>
            </>}
    </section>
  );
}
