import { useEffect, useRef, useState, type ReactNode } from "react";
import type { ArchiveDetail } from "./record-detail-data";
import { calendarDateLabel } from "./model";
import { RecordText } from "./RecordText";
import { Bookmark } from "lucide-react";

import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

function annotationLines(notes: string | null | undefined) {
  return notes?.split(",").map((line) => line.trim()).join("\n").trim() || "暂无注释。";
}

export function RecordVersions({ detail, editEntry }: { detail: ArchiveDetail; editEntry?: ReactNode }) {
  const { record, versions, version: initial } = detail;
  const [selectedId, setSelectedId] = useState(initial.id);
  const selected = versions.find(({ id }) => id === selectedId) ?? initial;
  const tabsRef = useRef<HTMLDivElement>(null);
  const date = calendarDateLabel(record.date ?? "");

  useEffect(() => {
    tabsRef.current?.querySelector<HTMLButtonElement>(`[data-value="${selected.id}"]`)?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [versions, selected.id]);

  return (
    <Tabs
      value={String(selected.id)}
      onValueChange={(value) => setSelectedId(Number(value))}
      ariaLabel="史事阅读版本"
    >
      {versions.length > 1 && (
        <TabsList ref={tabsRef} className="archive-versions">
          {versions.map((version) => (
            <TabsTrigger key={version.id} value={String(version.id)}>
              {version.name}
            </TabsTrigger>
          ))}
        </TabsList>
      )}
      <TabsContent value={String(selected.id)}>
        <article className="archive-reader-article">
          <header>
            <h3>
              {record.title}
              {selected.name === "原文" ? "" : ` · ${selected.name}`}
            </h3>
            <div className="archive-reader-meta-row">
              <div className="archive-reader-meta">
                {date && <span>{date}</span>}
                {record.grade && <span>{record.grade}</span>}
                <span>
                  {record.type === "zhengshi"
                    ? "正史"
                    : record.type === "waishi"
                      ? "外史"
                      : "戏史"}
                </span>
              </div>
              {editEntry && <div className="archive-reader-edit-entry">{editEntry}</div>}
            </div>
          </header>
          {selected.body ? (
            <RecordText value={selected.body} />
          ) : (
            <p>本版本暂无正文。</p>
          )}
          {selected.commentary && (
            <section aria-label="史评" className="archive-commentary">
              <p>{selected.commentary}</p>
            </section>
          )}
        </article>
        <section className="archive-notes" aria-label="史官注释">
          <h4>
            <Bookmark size={16} aria-hidden="true" /> 史官注释
          </h4>
          <p>{annotationLines(selected.notes)}</p>
        </section>
      </TabsContent>
    </Tabs>
  );
}
