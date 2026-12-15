import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import type { ArchiveDetail } from "./record-detail-data";
import { calendarDateLabel } from "./model";
import { RecordText } from "./RecordText";

function annotationLines(notes: string | null | undefined) {
  return notes?.split(",").map((line) => line.trim()).join("\n").trim() || "暂无注释。";
}

export function RecordVersions({ detail }: { detail: ArchiveDetail }) {
  const { record, versions, version: initial } = detail;
  const [selectedId, setSelectedId] = useState(initial.id);
  const selected = versions.find(({ id }) => id === selectedId) ?? initial;
  const panel = useId();
  const tabId = (id: number) => `${panel}-tab-${id}`;
  const tabRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const date = calendarDateLabel(record.date ?? "");

  useEffect(() => {
    const current = versions.findIndex((version) => version.id === selected.id);
    tabRefs.current[current]?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [versions, selected.id]);

  function onKeyDown(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    let next: number;
    switch (event.key) {
      case "ArrowRight": next = (index + 1) % versions.length; break;
      case "ArrowLeft": next = (index + versions.length - 1) % versions.length; break;
      case "Home": next = 0; break;
      case "End": next = versions.length - 1; break;
      default: return;
    }
    event.preventDefault();
    const tab = tabRefs.current[next];
    const version = versions[next];
    if (!tab || !version) return;
    setSelectedId(version.id);
    tab.focus();
  }

  return (
    <>
      <div className="archive-versions" role="tablist" aria-label="史事阅读版本">
        {versions.map((version, index) => (
          <button
            key={version.id} id={tabId(version.id)} type="button" role="tab"
            aria-selected={version.id === selected.id} aria-controls={panel}
            tabIndex={version.id === selected.id ? 0 : -1}
            ref={(element) => { tabRefs.current[index] = element; }}
            onKeyDown={(event) => onKeyDown(event, index)}
            onClick={() => setSelectedId(version.id)}
          >
            {version.name}
          </button>
        ))}
      </div>
      <div id={panel} role="tabpanel" aria-labelledby={tabId(selected.id)} tabIndex={0}>
        <article className="archive-reader-article">
          <header>
            <h3>{record.title}{selected.name === "原文" ? "" : ` · ${selected.name}`}</h3>
            {date && <p className="archive-date">{date}</p>}
          </header>
          {selected.body ? <RecordText value={selected.body} /> : <p>本版本暂无正文。</p>}
          {selected.commentary && (
            <section aria-label="史评" className="archive-commentary">
              <p>{selected.commentary}</p>
            </section>
          )}
        </article>
        <section className="archive-notes" aria-label="史官注释">
          <h4><span aria-hidden="true">📌 </span>史官注释</h4>
          <p>{annotationLines(selected.notes)}</p>
        </section>
      </div>
    </>
  );
}
