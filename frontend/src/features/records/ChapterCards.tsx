import { Link } from "react-router";
import { ALL_RECORDS_HREF, useArchiveHref } from "./records-navigation";
import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { EmptyState } from "@/components/ui/states";
import { useSession } from "@/session/session-context";
import type { Chapter } from "./chapter-data";
import type { ArchiveRecord } from "./data";
import { searchableText } from "./record-projection";
import { calendarDateLabel, previewText, withoutRecordReader } from "./model";

import { Input, Select } from "@/components/ui/controls";

export type RecordMap = ReadonlyMap<number, ArchiveRecord>;

export function linkedRecords(item: Chapter, records: RecordMap) {
  return item.recordIds.flatMap((id) => records.get(id) ?? []);
}

function ChapterLink({
  item,
  className,
  children,
}: {
  item: Chapter;
  className: string;
  children: ReactNode;
}) {
  const href = useArchiveHref();
  return (
    <Link
      to={href((previous) => ({
        ...withoutRecordReader(previous),
        reading: item.kind,
        readingId: item.id,
      }))}
      className={className}
      preventScrollReset
      state={{ archiveSectionEntry: `${item.kind}:${item.id}` }}
    >
      {children}
    </Link>
  );
}

export function ReaderRecordLink({
  id,
  children,
  className,
  sequence,
}: {
  id: number;
  children: ReactNode;
  className?: string;
  sequence?: number[];
}) {
  const href = useArchiveHref();
  return (
    <Link
      data-archive-record-id={id}
      to={href((previous) => ({
        ...withoutRecordReader(previous),
        readingRecord: id,
      }))}
      className={className ?? ""}
      preventScrollReset
      state={{
        archiveReaderEntry: id,
        ...(sequence ? { archiveReaderNeighbors: { sequence } } : {}),
      }}
    >
      {children}
    </Link>
  );
}

function excerpt(value: string) {
  return value.replace(/\s+/g, " ").slice(0, 180);
}

type Biography = Extract<Chapter, { kind: "biography" }>;

function Biographies({ rows }: { rows: Biography[] }) {
  return (
    <ul className="archive-person-grid">
      {rows.map((item) => (
        <li key={item.id}>
          <ChapterLink item={item} className="archive-person-card chapter-card">
            <strong role="heading" aria-level={3}>{item.person || item.title}</strong>
            {item.person && <span>{item.title}</span>}
            <span className="archive-person-bio">{excerpt(item.body)}</span>
            <span className="archive-more">阅读列传 →</span>
          </ChapterLink>
        </li>
      ))}
    </ul>
  );
}

export function BiographyList({ items }: { items: Chapter[] }) {
  const { snapshot } = useSession();
  const [term, setTerm] = useState("");
  const [sort, setSort] = useState("name");
  const needle = term.trim().toLocaleLowerCase();
  const rows = items.filter((item): item is Biography => item.kind === "biography");
  const label = (row: Biography) => sort === "title" ? row.title : row.person;
  const visible = rows.filter((row) => row.person && row.person.toLocaleLowerCase().includes(needle))
    .sort((a, b) => label(a).localeCompare(label(b), "zh-CN"));
  const pending = needle ? [] : rows.filter((row) => !row.person);
  return (
    <>
      <p>选择人物，阅读其列传。</p>
      {snapshot.identity?.rosterVerified && (
        <Link className="chapter-own" to="/editorial?tab=biography&own=1">
          编辑本人列传
        </Link>
      )}
      <div className="chapter-controls">
        <label>
          搜索人物
          <Input
            type="search"
            autoComplete="off"
            placeholder="输入姓名"
            value={term}
            onChange={(event) => setTerm(event.currentTarget.value)}
          />
        </label>
        <label>
          排序
          <Select
            value={sort}
            onChange={(event) => setSort(event.currentTarget.value)}
          >
            <option value="name">姓名</option>
            <option value="title">列传标题</option>
          </Select>
        </label>
      </div>
      {visible.length ? (
        <Biographies rows={visible} />
      ) : rows.length === 0 && !needle ? (
        <EmptyState
          variant="editorial"
          eyebrow="列传 · 卷帙待续"
          title="此卷尚无列传"
          description="本栏目暂无可供阅读的列传。"
          note="未载之事，亦待执笔。"
          action={
            <>
              <Link to={ALL_RECORDS_HREF}>浏览正史</Link>
              <Link to="/submit">提交草稿</Link>
            </>
          }
        />
      ) : (
        <EmptyState
          variant="compact"
          title={needle ? "未寻得相关列传。" : "暂无匹配列传。"}
        />
      )}
      {!!pending.length && (
        <section className="chapter-pending">
          <h3>待核验的历史列传</h3>
          <p>人物身份尚待核验。</p>
          <Biographies rows={pending} />
        </section>
      )}
    </>
  );
}

function topicImage(source: string) {
  if (!source.trim()) return;
  try {
    const url = new URL(source, window.location.href);
    if (["http:", "https:"].includes(url.protocol) && !url.username && !url.password) return url.href;
  } catch { return; }
}

function TopicCover({ source }: { source: string }) {
  const [failed, setFailed] = useState(false);
  const url = topicImage(source);
  return (
    <span className="chapter-cover" aria-hidden="true">
      {url && !failed
        ? <img src={url} alt="" loading="lazy" referrerPolicy="no-referrer" onError={() => setFailed(true)} />
        : "专题史"}
    </span>
  );
}

export function TopicList({ items, records }: { items: Chapter[]; records: RecordMap }) {
  if (!items.length) return (
    <EmptyState
      variant="editorial"
      eyebrow="专题史 · 卷帙待续"
      title="此卷尚无专题"
      description="本栏目暂无可供阅读的专题史。"
      note="未载之事，亦待执笔。"
      action={
        <>
          <Link to={ALL_RECORDS_HREF}>浏览正史</Link>
          <Link to="/submit">提交草稿</Link>
        </>
      }
    />
  );
  return (
    <ul className="archive-person-grid chapter-topics">
      {items.map((item) => item.kind === "topic" && (
        <li key={item.id}>
          <ChapterLink item={item} className="archive-person-card chapter-card">
            <TopicCover source={item.cover} />
            <strong role="heading" aria-level={3}>{item.title}</strong>
            <span className="archive-person-bio">{excerpt(item.body)}</span>
            <span>{linkedRecords(item, records).length} 条可阅读史事</span>
            <span className="archive-more">查看专题 →</span>
          </ChapterLink>
        </li>
      ))}
    </ul>
  );
}

export type ReadingCard = {
  target: ArchiveRecord | Extract<Chapter, { kind: "committee" }>;
  source?: string;
  summary?: string;
  eventId?: number;
};

export function ReadingTimeline({
  cards,
  sequence: orderedSequence,
}: {
  cards: ReadingCard[];
  sequence?: number[];
}) {
  const list = useRef<HTMLUListElement>(null);
  const sequence =
    orderedSequence ??
    cards.flatMap(({ target }) => ("kind" in target ? [] : [target.id]));
  useLayoutEffect(() => {
    const nodes = list.current?.querySelectorAll(".archive-preview > span");
    if (!nodes?.length) return;
    const mark = (text: Element) => {
      const box = text.parentElement;
      if (box)
        box.classList.toggle(
          "is-overflowing",
          text.scrollHeight > box.clientHeight + 1,
        );
    };
    const observer =
      typeof ResizeObserver === "undefined"
        ? undefined
        : new ResizeObserver((entries) =>
            entries.forEach(({ target }) => mark(target)),
          );
    nodes.forEach((node) => {
      mark(node);
      observer?.observe(node);
    });
    return () => observer?.disconnect();
  }, [cards]);
  return (
    <ul className="archive-records chapter-timeline" ref={list}>
      {cards.map(({ target, source, summary, eventId }) => {
        const isChapter = "kind" in target;
        const text =
          summary ||
          (isChapter ? target.body : searchableText(target).content) ||
          "";
        const content = (
          <>
            <span className="archive-date">
              {calendarDateLabel(target.date ?? "") ?? "日期未录"}
            </span>
            {source && <span className="chapter-source">来源：{source}</span>}
            <h3>{target.title}</h3>
            <span className="archive-preview">
              <span>{previewText(text.replace(/\s+/g, " "))}</span>
            </span>
            <span className="archive-more">
              {isChapter ? "阅读全文" : "阅读史事"} →
            </span>
          </>
        );
        return (
          <li className="archive-record" key={eventId ?? target.id}>
            {isChapter ? (
              <ChapterLink className="archive-record-link" item={target}>
                {content}
              </ChapterLink>
            ) : (
              <ReaderRecordLink
                className="archive-record-link"
                id={target.id}
                sequence={sequence}
              >
                {content}
              </ReaderRecordLink>
            )}
          </li>
        );
      })}
    </ul>
  );
}
