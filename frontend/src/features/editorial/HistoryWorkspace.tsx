import { useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { effectiveContentAccessLevel } from "@/session/committee-roles";
import { LEGACY_GRADES, type LegacySearch } from "@/app/legacy-routing";
import {
  EditorQueryState, queryData, sourceChoices, useEditor, useEditorQuery, writeError,
} from "./lifecycle";
import { historyItems, relations, timeline } from "./section-editor-data";
import { formValue, SafeForm } from "./SectionForms";

import { FormField, Input, NumberInput, Select, Textarea } from "@/components/ui/controls";

type Guard = { dirty: () => void; saved: () => void; discard: () => boolean };
const sourceLabels = { record: "史事", committee_history: "委员会史" };
const relationPresets = ["前因", "后续", "同一事件", "补充", "相互印证"];

export function TimelineWorkspace({ search, update, dirty, saved, discard }: Guard & {
  search: LegacySearch; update: (filter: { year: string; semester: string; source: string }) => void;
}) {
  const { identity, write } = useEditor();
  const year = /^\d{4}$/.test(String(search.year ?? "")) ? String(search.year) : "";
  const semester = LEGACY_GRADES.find((value) => value === search.semester) ?? "";
  const source = search.source === "record" || search.source === "committee_history" ? search.source : "";
  const params = new URLSearchParams();
  if (year) params.set("year", year);
  if (semester) params.set("semester", semester);
  if (source) params.set("source", source);
  const suffix = params.size ? `?${params}` : "";
  const listQuery = useEditorQuery(["timeline"], `/api/timeline${suffix}`, timeline);
  const allQuery = useEditorQuery(["timeline"], "/api/timeline", timeline, !!suffix);
  const recordsQuery = useEditorQuery(["timeline-records"], "/api/records", sourceChoices);
  const historiesQuery = useEditorQuery(["timeline-committee"], "/api/committee-history", historyItems);
  const [selection, setSelection] = useState<{ type: "record" | "committee_history"; id: number }>({ type: "record", id: 0 });
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const entries = queryData(listQuery);
  const all = suffix ? queryData(allQuery) : entries;
  const records = queryData(recordsQuery);
  const histories = queryData(historiesQuery);
  if (!entries) return <EditorQueryState query={listQuery} label="年表" />;
  if (!all) return <EditorQueryState query={allQuery} label="完整年表" />;
  if (!records) return <EditorQueryState query={recordsQuery} label="史事" />;
  if (!histories) return <EditorQueryState query={historiesQuery} label="委员会史" />;
  const options = (selection.type === "record" ? records : histories).filter(
    (item) => item.access_level <= effectiveContentAccessLevel(identity),
  );
  const current = all.find((row) => row.source_type === selection.type && row.source_id === selection.id);
  function applyFilter(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!discard()) return;
    const form = new FormData(event.currentTarget);
    update({ year: formValue(form, "year"), semester: formValue(form, "semester"), source: formValue(form, "source") });
  }
  return (
    <>
      <section className="editorial-panel">
        <h2>大事年表</h2>
        <form
          key={suffix}
          className="editorial-controls"
          onSubmit={applyFilter}
        >
          <FormField label="年份">
            <NumberInput
              name="year"
              min={1900}
              max={9999}
              defaultValue={year}
            />
          </FormField>
          <FormField label="学期">
            <Select name="semester" defaultValue={semester}>
              <option value="">全部</option>
              {LEGACY_GRADES.map((grade) => (
                <option value={grade} key={grade}>
                  {grade}
                </option>
              ))}
            </Select>
          </FormField>
          <FormField label="来源">
            <Select name="source" defaultValue={source}>
              <option value="">全部</option>
              <option value="record">史事</option>
              <option value="committee_history">委员会史</option>
            </Select>
          </FormField>
          <Button type="submit" variant="outline">
            筛选
          </Button>
          <Button
            type="button"
            variant="ghost"
            onClick={() => {
              if (discard()) update({ year: "", semester: "", source: "" });
            }}
          >
            清除
          </Button>
        </form>
        {source !== "record" &&
          semester &&
          !["七上", "七下", "八上"].includes(semester) && (
            <p>该学期日期尚未确认，委员会史暂不参与筛选。</p>
          )}
        {message && <p role="status">{message}</p>}
        <ul className="editorial-list">
          {entries
            .filter(
              (row) =>
                row.access_level <= effectiveContentAccessLevel(identity),
            )
            .map((row) => (
              <li key={row.id} className="editorial-card">
                <h3>
                  {row.event_date || "日期未录"} · {row.title}
                </h3>
                <p>
                  {sourceLabels[row.source_type]} · 重要程度 {row.importance}
                </p>
                <p>{row.summary}</p>
                <div className="editorial-actions">
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => {
                      if (discard())
                        setSelection({
                          type: row.source_type,
                          id: row.source_id,
                        });
                    }}
                  >
                    编辑年表条目
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    disabled={busy}
                    onClick={() => {
                      if (
                        !discard() ||
                        !window.confirm("移除这条年表条目？来源史事不会删除。")
                      )
                        return;
                      setMessage("");
                      setBusy(true);
                      void write(
                        `/api/timeline/${row.id}`,
                        "DELETE",
                        undefined,
                        row.revision,
                      )
                        .then(
                          () => setMessage("年表条目已移除，来源保留。"),
                          (error: unknown) => setMessage(writeError(error)),
                        )
                        .finally(() => setBusy(false));
                    }}
                  >
                    移除年表条目
                  </Button>
                </div>
              </li>
            ))}
        </ul>
        {!entries.length && <p>暂无年表条目。</p>}
      </section>
      <section className="editorial-panel">
        <h2>添加 / 更新年表来源</h2>
        <div className="editorial-controls">
          <label>
            来源类型
            <Select
              value={selection.type}
              onChange={(event) => {
                if (discard())
                  setSelection({
                    type:
                      event.currentTarget.value === "record"
                        ? "record"
                        : "committee_history",
                    id: 0,
                  });
              }}
            >
              <option value="record">史事</option>
              <option value="committee_history">委员会史</option>
            </Select>
          </label>
          <label>
            来源
            <Select
              value={selection.id}
              onChange={(event) => {
                if (discard())
                  setSelection({
                    ...selection,
                    id: Number(event.currentTarget.value),
                  });
              }}
            >
              <option value={0}>请选择</option>
              {options.map((item) => (
                <option value={item.id} key={item.id}>
                  {item.title}
                </option>
              ))}
            </Select>
          </label>
        </div>
        {!!selection.id && options.some((item) => item.id === selection.id) && (
          <SafeForm
            key={`${selection.type}:${selection.id}:${current?.revision ?? 0}`}
            dirty={dirty}
            after={saved}
            save={async (data) => {
              await write(
                "/api/timeline",
                "POST",
                {
                  sourceType: selection.type,
                  sourceId: selection.id,
                  summary: formValue(data, "summary"),
                  importance: Number(formValue(data, "importance")),
                  displayOrder: Number(formValue(data, "displayOrder")),
                },
                current?.revision ?? 0,
              );
            }}
          >
            <label>
              摘要
              <Textarea name="summary" defaultValue={current?.summary ?? ""} />
            </label>
            <label>
              重要程度（0–5）
              <NumberInput
                name="importance"
                min={0}
                max={5}
                defaultValue={current?.importance ?? 0}
              />
            </label>
            <label>
              排序
              <NumberInput
                name="displayOrder"
                defaultValue={current?.display_order ?? 0}
              />
            </label>
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                if (discard()) void (suffix ? allQuery : listQuery).refetch();
              }}
            >
              重新读取修订
            </Button>
          </SafeForm>
        )}
      </section>
    </>
  );
}

export function RelationWorkspace({ dirty, saved, discard }: Guard) {
  const { identity, write } = useEditor();
  const recordsQuery = useEditorQuery(["relation-sources"], "/api/records", sourceChoices);
  const records = queryData(recordsQuery);
  const [source, setSource] = useState(0);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const active =
    records?.some(
      (item) =>
        item.id === source &&
        item.access_level <= effectiveContentAccessLevel(identity),
    ) ?? false;
  const relationsQuery = useEditorQuery(["relations", source], `/api/records/${source}/relations`, relations, active);
  const items = queryData(relationsQuery);
  if (!records) return <EditorQueryState query={recordsQuery} label="史事" />;
  const choices = records.filter(
    (item) => item.access_level <= effectiveContentAccessLevel(identity),
  );
  return (
    <section className="editorial-panel">
      <h2>史事关联</h2>
      <div className="editorial-controls">
        <label>
          来源史事
          <Select
            value={source}
            onChange={(event) => {
              if (discard()) {
                setSource(Number(event.currentTarget.value));
                setMessage("");
              }
            }}
          >
            <option value={0}>请选择史事</option>
            {choices.map((item) => (
              <option key={item.id} value={item.id}>
                {item.title}
              </option>
            ))}
          </Select>
        </label>
      </div>
      {active && (
        <>
          {message && <p role="status">{message}</p>}
          {!items ? (
            <EditorQueryState query={relationsQuery} label="关联史事" />
          ) : (
            <ul className="editorial-list">
              {items
                .filter(
                  (item) =>
                    item.access_level <= effectiveContentAccessLevel(identity),
                )
                .map((item) => (
                  <li className="editorial-card" key={item.id}>
                    <h3>
                      {item.relation_type} · {item.title}
                    </h3>
                    <Button
                      type="button"
                      variant="outline"
                      disabled={busy}
                      onClick={() => {
                        if (
                          !discard() ||
                          !window.confirm(
                            "解除这条史事关联？史事本身不会删除。",
                          )
                        )
                          return;
                        setMessage("");
                        setBusy(true);
                        void write(
                          `/api/relations/${item.id}`,
                          "DELETE",
                          undefined,
                          item.revision,
                        )
                          .then(
                            () => setMessage("关联已解除。"),
                            (error: unknown) => setMessage(writeError(error)),
                          )
                          .finally(() => setBusy(false));
                      }}
                    >
                      解除关联
                    </Button>
                  </li>
                ))}
            </ul>
          )}
          <SafeForm
            key={source}
            dirty={dirty}
            after={saved}
            label="建立关联"
            save={async (data) => {
              const targetRecordId = Number(formValue(data, "targetRecordId"));
              if (
                !choices.some((row) => row.id === targetRecordId) ||
                targetRecordId === source
              )
                return;
              await write(`/api/records/${source}/relations`, "POST", {
                targetRecordId,
                relationType: formValue(data, "relationType").trim(),
              });
            }}
          >
            <label>
              关联史事
              <Select name="targetRecordId" required>
                <option value="">请选择</option>
                {choices
                  .filter(({ id }) => id !== source)
                  .map(({ id, title }) => (
                    <option value={id} key={id}>
                      {title}
                    </option>
                  ))}
              </Select>
            </label>
            <label>
              关联类型
              <Input
                name="relationType"
                defaultValue="前因"
                list="relation-presets"
                maxLength={80}
                required
              />
            </label>
            <datalist id="relation-presets">
              {relationPresets.map((label) => (
                <option value={label} key={label} />
              ))}
            </datalist>
          </SafeForm>
        </>
      )}
    </section>
  );
}
