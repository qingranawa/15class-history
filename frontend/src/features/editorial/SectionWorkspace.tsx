import { GovernancePanel } from "./GovernancePanel";
import {
  RevisionPolicyFields,
  revisionRequest,
  isGovernanceLeader,
} from "./GovernanceRevisionFields";
import { SearchToolbar } from "@/components/ui/search-toolbar";
import { useEffect, useRef, useState } from "react";
import { EditorialComposerToolbar } from "./EditorialComposerToolbar";
import "./record-details.css";
import "./commemoration-calendar.css";
import { EditorialManagementCard } from "./EditorialManagementCard";
import { EditorialComposerBody, type ComposerPane } from "./EditorialComposer";
import { RecordText } from "@/features/records/RecordText";
import { useEditPanelFocus } from "./useEditPanelFocus";
import { EmptyState } from "@/components/ui/states";
import { TablePageSkeleton } from "@/components/ui/page-skeletons";
import { Button } from "@/components/ui/button";
import { z } from "zod";
import { effectiveContentAccessLevel } from "@/session/committee-roles";
import {
  EditorialInputError,
  EditorQueryState,
  personChoices,
  queryData,
  roleAtLeast,
  sourceChoices,
  useEditor,
  useEditorQuery,
  writeError,
} from "./lifecycle";
import {
  biography,
  biographyHistory,
  historyItems,
  ids,
  mapCommittee,
  mapMemorial,
  mapTopic,
  memorials,
  topics,
  type FieldValue,
} from "./section-editor-data";
import { AssociationPicker } from "./AssociationPicker";
import { formIds } from "./association-utils";
import { formValue, levelOptions, SafeForm } from "./SectionForms";

import {
  Checkbox,
  Input,
  NumberInput,
  Select,
  Textarea,
} from "@/components/ui/controls";

export type SectionMode = "committee" | "topics" | "commemorations";
const headings = {
  committee: "委员会史",
  topics: "专题史",
  commemorations: "纪念日",
};
const routes = {
  committee: "/api/committee-history",
  topics: "/api/topics",
  commemorations: "/api/commemorations",
};
const strings = {
  draft: "草稿",
  published: "已发布",
  hidden: "隐藏",
  withdrawn: "撤回",
};
const allowedCover = (source: string) => {
  if (!source) return true;
  try {
    const url = new URL(source, window.location.origin);
    return /^https?:$/.test(url.protocol) && !url.username && !url.password;
  } catch {
    return false;
  }
};

function SectionBody({
  initial,
  required = false,
}: {
  initial: string;
  required?: boolean;
}) {
  const [body, setBody] = useState(initial);
  const [pane, setPane] = useState<ComposerPane>("edit");
  return (
    <EditorialComposerBody
      pane={pane}
      onPaneChange={setPane}
      tools={
        <span className="editorial-record-tools">
          {Array.from(body).length} 字
        </span>
      }
      preview={
        <article className="record-editor__paper">
          <RecordText value={body} />
        </article>
      }
    >
      <label>
        正文
        <Textarea
          name="body"
          aria-label="正文"
          value={body}
          required={required}
          rows={14}
          onInvalid={(event) => {
            const field = event.currentTarget;
            setPane("edit");
            requestAnimationFrame(() => field.focus());
          }}
          onChange={(event) => setBody(event.currentTarget.value)}
        />
      </label>
    </EditorialComposerBody>
  );
}

export function EditorialSection({
  mode,
  dirty,
  saved,
  discard,
}: {
  mode: SectionMode;
  dirty: () => void;
  saved: () => void;
  discard: () => boolean;
}) {
  const { identity, write } = useEditor();
  const [item, setItem] = useState<{ id: number; revision: number } | null>(
    null,
  );
  const [form, setForm] = useState(0);
  const [creating, setCreating] = useState(false);
  const [committeeUrgent, setCommitteeUrgent] = useState(false);
  const [committeeNotice, setCommitteeNotice] = useState("");
  const [searchText, setSearchText] = useState("");
  const [calendarOpen, setCalendarOpen] = useState(false);
  const [calendarMonth, setCalendarMonth] = useState(
    () => new Date().getMonth() + 1,
  );
  const [calendarDay, setCalendarDay] = useState<number | null>(null);
  const createTrigger = useRef<HTMLButtonElement>(null);
  const [expanded, setExpanded] = useState<number | null>(null);
  const restoreTrigger = useRef<number | null>(null);
  useEffect(() => {
    if (item || creating || restoreTrigger.current === null) return;
    const trigger = document.querySelector<HTMLButtonElement>(
      `[data-record-trigger="${restoreTrigger.current}"]`,
    );
    (trigger ?? createTrigger.current)?.focus();
    restoreTrigger.current = null;
  }, [item, creating]);
  const editPanel = useEditPanelFocus<HTMLHeadingElement>();
  const [unavailable, setUnavailable] = useState(false);
  const base = routes[mode];
  const recordsQuery = useEditorQuery(
    ["section-associations"],
    "/api/records",
    sourceChoices,
  );
  const peopleQuery = useEditorQuery(
    ["people"],
    "/api/characters",
    personChoices,
    mode === "committee",
  );
  const historiesQuery = useEditorQuery(
    ["chapters"],
    routes.committee,
    historyItems,
    mode === "committee",
  );
  const topicsQuery = useEditorQuery(
    ["chapters"],
    routes.topics,
    topics,
    mode !== "committee",
  );
  const memorialsQuery = useEditorQuery(
    ["chapters"],
    routes.commemorations + "?all=1",
    memorials,
    mode === "commemorations",
  );
  const records = queryData(recordsQuery);
  const people = queryData(peopleQuery);
  const histories = queryData(historiesQuery);
  const topicRows = queryData(topicsQuery);
  const commemorations = queryData(memorialsQuery);
  const heading = headings[mode];
  const currentRows =
    mode === "committee"
      ? historiesQuery
      : mode === "topics"
        ? topicsQuery
        : memorialsQuery;
  if (unavailable && currentRows.isFetching)
    return (
      <p role="alert">内容已不存在或不可访问，原表单已清除。正在核对栏目。</p>
    );
  const pending = (
    <TablePageSkeleton
      rows={5}
      label={`正在读取${heading}`}
      className="page-skeleton--editorial-records"
    />
  );
  if (!records)
    return recordsQuery.isPending ? (
      pending
    ) : (
      <EditorQueryState query={recordsQuery} label="史事" />
    );
  if (mode === "committee" && !people)
    return peopleQuery.isPending ? (
      pending
    ) : (
      <EditorQueryState query={peopleQuery} label="人物" />
    );
  if (mode === "committee" && !histories)
    return historiesQuery.isPending ? (
      pending
    ) : (
      <EditorQueryState query={historiesQuery} label={heading} />
    );
  if (mode !== "committee" && !topicRows)
    return topicsQuery.isPending ? (
      pending
    ) : (
      <EditorQueryState query={topicsQuery} label="专题" />
    );
  if (mode === "commemorations" && !commemorations)
    return memorialsQuery.isPending ? (
      pending
    ) : (
      <EditorQueryState query={memorialsQuery} label={heading} />
    );
  const rows =
    mode === "committee"
      ? (histories ?? []).map(mapCommittee)
      : mode === "topics"
        ? (topicRows ?? []).map(mapTopic)
        : (commemorations ?? []).map(mapMemorial);
  const current =
    item &&
    rows.find(
      (row) =>
        row.id === item.id &&
        row.level <= effectiveContentAccessLevel(identity),
    );
  const currentSelection =
    !item || (!!current && current.revision === item.revision);
  const fields: Record<string, FieldValue> | undefined =
    currentSelection && current ? current.fields : undefined;
  const get = (key: string, fallback: string | number = "") => {
    const value = fields?.[key];
    return typeof value === "string" || typeof value === "number"
      ? value
      : fallback;
  };
  const recordOptions = records
    .filter((row) => row.access_level <= effectiveContentAccessLevel(identity))
    .map((row) => ({ id: row.id, label: row.title }));
  // Intersect section links with the records visible to this editor (including draft ownership).
  const visibleRecords = new Set(recordOptions.map(({ id }) => id));
  const readableIds = (value: FieldValue | undefined) =>
    ids(value).filter((id) => visibleRecords.has(id));
  const maxLevel = Math.min(5, effectiveContentAccessLevel(identity));
  function select(next: typeof item) {
    if (!discard()) return;
    setCommitteeUrgent(false);
    if (next) setCommitteeNotice("");
    if (!next) restoreTrigger.current = item?.id ?? 0;
    setCreating(false);
    setItem(next && { id: next.id, revision: next.revision });
    setExpanded(null);
    setUnavailable(false);
    setForm((current) => current + 1);
    if (next) editPanel.reveal();
  }
  function clearUnavailable() {
    saved();
    setItem(null);
    setCreating(false);
    setUnavailable(true);
    setForm((next) => next + 1);
    void currentRows.refetch();
  }
  async function save(data: FormData) {
    if (!currentSelection)
      throw new EditorialInputError("内容权限或修订已改变，请重新读取。");
    const str = (key: string) => formValue(data, key);
    const title = str("title").trim();
    if (!title) throw new EditorialInputError("标题不能为空。");
    const common = { title, accessLevel: Number(str("accessLevel")) };
    let body: object;
    if (mode === "committee") {
      body = {
        ...common,
        body: str("body"),
        notes: str("notes"),
        commentary: str("commentary"),
        eventDate: str("eventDate"),
        status:
          get("status", "draft") === "published"
            ? str("status") || "published"
            : get("status", "draft"),
        relatedRecordIds: formIds(data, "relatedRecordIds"),
        relatedCharacterIds: formIds(data, "relatedCharacterIds"),
      };
    } else if (mode === "topics") {
      const coverImage = str("coverImage").trim();
      if (!allowedCover(coverImage))
        throw new EditorialInputError("只接受 HTTP 或 HTTPS 封面链接。");
      body = {
        ...common,
        summary: str("summary"),
        coverImage,
        status: str("status"),
        sortMode: str("sortMode"),
        displayOrder: Number(str("displayOrder")),
        recordIds: formIds(data, "recordIds"),
      };
    } else {
      const month = Number(str("month"));
      const day = Number(str("day"));
      const recurring = new Date(Date.UTC(2000, month - 1, day));
      // Same recurring calendar validation as the authoritative backend:
      // February 29 is a lawful annual recurrence even in a non-leap year.
      if (
        !Number.isInteger(month) ||
        !Number.isInteger(day) ||
        month < 1 ||
        month > 12 ||
        day < 1 ||
        recurring.getUTCMonth() + 1 !== month ||
        recurring.getUTCDate() !== day
      )
        throw new EditorialInputError("纪念日日期无效。");
      const displayFrom = str("displayFrom");
      const displayUntil = str("displayUntil");
      if (displayFrom && displayUntil && displayFrom > displayUntil)
        throw new EditorialInputError("纪念展示时段无效。");
      body = {
        ...common,
        month,
        day,
        eventYear: str("eventYear") ? Number(str("eventYear")) : null,
        description: str("description"),
        relatedRecordIds: formIds(data, "relatedRecordIds"),
        relatedTopicIds: formIds(data, "relatedTopicIds"),
        enabled: data.has("enabled"),
        displayFrom: str("displayFrom"),
        displayUntil: str("displayUntil"),
      };
    }
    if (mode === "committee" && item && get("status") !== "draft") {
      const request = revisionRequest(
        data,
        body,
        isGovernanceLeader(identity.role),
        Number(get("accessLevel", 0)),
      );
      await write(
        `${base}/${item.id}${request.urgent ? "" : "/governance"}`,
        request.urgent ? "PUT" : "POST",
        request.body,
        item.revision,
      );
      setCommitteeNotice(
        request.urgent
          ? "先行修订已执行，仍须提交独立后续审议。"
          : "委员会史修订申请已提交，尚未改变现行内容。",
      );
      return;
    }
    await write(
      item ? `${base}/${item.id}` : base,
      item ? "PUT" : "POST",
      body,
      item?.revision,
    );
  }
  const visibleRows = rows.filter(
    (row) => row.level <= effectiveContentAccessLevel(identity),
  );
  const keyword = searchText.trim().toLocaleLowerCase();
  const matches = visibleRows.filter(
    (row) =>
      (mode !== "commemorations" ||
        calendarDay === null ||
        (row.fields.month === calendarMonth &&
          row.fields.day === calendarDay)) &&
      (!keyword ||
        [
          row.title,
          row.fields.body,
          row.fields.summary,
          row.fields.description,
          row.fields.eventDate,
          row.fields.month,
          row.fields.day,
        ].some((value) =>
          String(value ?? "")
            .toLocaleLowerCase()
            .includes(keyword),
        )),
  );
  const memorialCounts = new Map<number, number>();
  if (mode === "commemorations" && calendarOpen) {
    for (const row of visibleRows) {
      if (
        row.fields.month === calendarMonth &&
        typeof row.fields.day === "number"
      )
        memorialCounts.set(
          row.fields.day,
          (memorialCounts.get(row.fields.day) ?? 0) + 1,
        );
    }
  }
  return (
    <>
      {committeeNotice && mode === "committee" && (
        <p role="status">{committeeNotice}</p>
      )}
      {!item && (
        <section className="editorial-panel">
          <header className="admin-workspace-heading">
            <h2>{heading}</h2>
          </header>
          <SearchToolbar
            title={heading}
            fields={{
              search: { label: `搜索${heading}`, value: searchText },
            }}
            count={matches.length}
            onApply={(next) => {
              setSearchText(next.search);
              setExpanded(null);
            }}
            actions={
              <>
                {mode === "commemorations" && (
                  <Button
                    type="button"
                    variant="outline"
                    aria-expanded={calendarOpen}
                    onClick={() => {
                      setCalendarOpen((open) => !open);
                      setCalendarDay(null);
                      setExpanded(null);
                    }}
                  >
                    纪念日历
                  </Button>
                )}
                <Button
                  type="button"
                  ref={createTrigger}
                  onClick={() => {
                    if (!discard()) return;
                    setCreating(true);
                    setExpanded(null);
                    setForm((next) => next + 1);
                    setUnavailable(false);
                    editPanel.reveal();
                  }}
                >
                  新增条目
                </Button>
              </>
            }
          />
          {unavailable && (
            <p role="alert">
              内容已不存在或不可访问，原表单已清除。请从重新核对的列表选择。
            </p>
          )}
          {mode === "commemorations" && calendarOpen && (
            <section
              className="editorial-panel commemoration-calendar"
              aria-label="循环纪念日历"
            >
              <div className="editorial-controls">
                <label>
                  日历月份
                  <Select
                    value={String(calendarMonth)}
                    onChange={(event) => {
                      setCalendarMonth(Number(event.currentTarget.value));
                      setCalendarDay(null);
                      setExpanded(null);
                    }}
                  >
                    {Array.from({ length: 12 }, (_, i) => (
                      <option key={i + 1} value={i + 1}>
                        {i + 1}月
                      </option>
                    ))}
                  </Select>
                </label>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => {
                    setCalendarDay(null);
                    setExpanded(null);
                  }}
                >
                  显示全部日期
                </Button>
              </div>
              <p>
                按每年循环的月日查找纪念条目，保留闰日。日期格数量为具备访问权限的条目，周年以服务器记录为准。
              </p>
              <div className="commemoration-calendar__days">
                {Array.from(
                  {
                    length: new Date(
                      Date.UTC(2000, calendarMonth, 0),
                    ).getUTCDate(),
                  },
                  (_, index) => {
                    const day = index + 1;
                    const count = memorialCounts.get(day) ?? 0;
                    return (
                      <Button
                        key={day}
                        type="button"
                        variant={calendarDay === day ? "default" : "outline"}
                        className="commemoration-calendar__day"
                        aria-pressed={calendarDay === day}
                        aria-label={`${calendarMonth}月${day}日，${count}项纪念日`}
                        onClick={() => {
                          setCalendarDay((active) =>
                            active === day ? null : day,
                          );
                          setExpanded(null);
                        }}
                      >
                        <span>{day}</span>
                        <small>{count ? `${count}项` : "—"}</small>
                      </Button>
                    );
                  },
                )}
              </div>
              {calendarDay !== null && (
                <p aria-live="polite">
                  已选 {calendarMonth}月{calendarDay}日，可直接新增该日期条目。
                </p>
              )}
            </section>
          )}
          <ul className="editorial-list">
            {matches.map((row) => {
              const preview = String(
                row.fields.body ??
                  row.fields.summary ??
                  row.fields.description ??
                  "",
              );
              const status =
                typeof row.fields.status === "string" &&
                row.fields.status in strings
                  ? strings[row.fields.status as keyof typeof strings]
                  : row.fields.enabled
                    ? "启用"
                    : "停用";
              const controls = `section-preview-${mode}-${row.id}`;
              return (
                <EditorialManagementCard
                  titleHeading
                  key={row.id}
                  id={row.id}
                  title={row.title}
                  heading={
                    mode === "committee"
                      ? `${row.fields.eventDate || "未定日期"} · `
                      : undefined
                  }
                  expanded={expanded === row.id}
                  controls={controls}
                  onToggle={() =>
                    setExpanded(expanded === row.id ? null : row.id)
                  }
                  meta={
                    <>
                      {mode === "commemorations" && (
                        <>
                          {row.fields.month} 月 {row.fields.day} 日 ·{" "}
                          {row.fields.yearsSince == null
                            ? "周年待设"
                            : `${row.fields.yearsSince} 周年`}{" "}
                          ·{" "}
                        </>
                      )}
                      Lv.{row.level} · {status}
                      {mode === "topics" &&
                        ` · ${readableIds(row.fields.recordIds).length} 条可访问史事`}
                      {mode === "commemorations" &&
                        ` · 关联史事 ${readableIds(row.fields.relatedRecordIds).join(", ") || "无"}`}
                    </>
                  }
                  excerpt={preview}
                  actions={
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => select(row)}
                    >
                      编辑
                    </Button>
                  }
                >
                  {expanded === row.id && (
                    <section
                      className="editorial-panel"
                      id={controls}
                      aria-label="条目预览"
                    >
                      <div className="editorial-actions">
                        <h3>{row.title}</h3>
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          onClick={() => setExpanded(null)}
                        >
                          关闭预览
                        </Button>
                      </div>
                      <article className="record-editor__paper">
                        <RecordText value={preview} />
                      </article>
                      {row.fields.notes && (
                        <section>
                          <h4>注释</h4>
                          <RecordText value={String(row.fields.notes)} />
                        </section>
                      )}
                      {mode === "committee" && (
                        <GovernancePanel
                          base={`${base}/${row.id}`}
                          revision={row.revision}
                          current={row.fields}
                          canRequestPublish={row.fields.status !== "published"}
                          canRequestDelete={
                            row.fields.status !== "draft" &&
                            roleAtLeast(identity.role, "SupervisorGeneral")
                          }
                          protection={
                            row.fields.status !== "draft"
                              ? { value: row.level, max: maxLevel }
                              : undefined
                          }
                          canExecute={roleAtLeast(
                            identity.role,
                            "SupervisorGeneral",
                          )}
                          refresh={async () => {
                            await historiesQuery.refetch({
                              throwOnError: true,
                            });
                          }}
                        />
                      )}
                      {row.fields.commentary && (
                        <section>
                          <h4>史评</h4>
                          <RecordText value={String(row.fields.commentary)} />
                        </section>
                      )}
                    </section>
                  )}
                </EditorialManagementCard>
              );
            })}
          </ul>
          {!matches.length && (
            <EmptyState
              title={visibleRows.length ? "没有匹配条目。" : "暂无条目。"}
            />
          )}
        </section>
      )}
      {(item || creating) && (
        <section className="editorial-panel">
          {!currentSelection && (
            <h2 ref={editPanel.ref} tabIndex={-1}>
              重新读取{heading}
            </h2>
          )}
          {item && !currentSelection && (
            <div className="editorial-actions">
              <Button
                type="button"
                variant="outline"
                onClick={() => select(null)}
              >
                新建条目
              </Button>
              <Button
                type="button"
                variant="outline"
                onClick={() => select(current || null)}
              >
                载入当前修订
              </Button>
            </div>
          )}
          {!currentSelection && (
            <p role="alert">
              {current
                ? "修订已改变，请重新读取并核对。"
                : "内容已不可访问，已隐藏原有表单。"}
            </p>
          )}
          {unavailable && (
            <p role="alert">
              内容已不存在或不可访问，原表单已清除。请从重新核对的列表选择。
            </p>
          )}
          {currentSelection && (
            <SafeForm
              key={form}
              save={save}
              label={
                mode === "committee" && item && get("status") !== "draft"
                  ? committeeUrgent
                    ? "确认先行修订"
                    : "提交修订申请"
                  : "保存"
              }
              dirty={dirty}
              onUnavailable={clearUnavailable}
              renderToolbar={(actions) => (
                <EditorialComposerToolbar
                  title={item ? `编辑：${get("title")}` : `新增${heading}`}
                  titleRef={editPanel.ref}
                  {...actions}
                />
              )}
              cancel={() => select(null)}
              after={() => {
                saved();
                restoreTrigger.current = item?.id ?? 0;
                setCalendarDay(null);
                setItem(null);
                setCreating(false);
                setUnavailable(false);
                setForm((next) => next + 1);
              }}
            >
              <label>
                标题
                <Input
                  name="title"
                  defaultValue={get("title")}
                  maxLength={200}
                  required
                />
              </label>
              {mode === "committee" && (
                <>
                  <label>
                    日期
                    <Input
                      type="date"
                      name="eventDate"
                      defaultValue={get("eventDate")}
                    />
                  </label>
                  <SectionBody initial={String(get("body"))} />
                  <label>
                    注释
                    <Textarea name="notes" defaultValue={get("notes")} />
                  </label>
                  <label>
                    史评
                    <Textarea
                      name="commentary"
                      defaultValue={get("commentary")}
                    />
                  </label>
                  <AssociationPicker
                    name="relatedCharacterIds"
                    label="关联人物"
                    initial={ids(fields?.relatedCharacterIds)}
                    choices={(people ?? []).map(({ id, name }) => ({
                      id,
                      label: name,
                    }))}
                    changed={dirty}
                  />
                </>
              )}
              {mode === "topics" && (
                <>
                  <label>
                    简介
                    <Textarea name="summary" defaultValue={get("summary")} />
                  </label>
                  <label>
                    封面图 URL
                    <Input name="coverImage" defaultValue={get("coverImage")} />
                  </label>
                  <label>
                    展示排序
                    <Select
                      name="sortMode"
                      defaultValue={get("sortMode", "chronology")}
                    >
                      <option value="chronology">按时间</option>
                      <option value="custom">指定顺序</option>
                    </Select>
                  </label>
                  <label>
                    专题顺序
                    <NumberInput
                      name="displayOrder"
                      defaultValue={get("displayOrder", 0)}
                    />
                  </label>
                </>
              )}
              {mode === "commemorations" ? (
                <>
                  <div className="editorial-controls">
                    <label>
                      月份
                      <NumberInput
                        name="month"
                        min={1}
                        max={12}
                        defaultValue={get(
                          "month",
                          !item && calendarDay !== null ? calendarMonth : "",
                        )}
                        required
                      />
                    </label>
                    <label>
                      日期
                      <NumberInput
                        name="day"
                        min={1}
                        max={31}
                        defaultValue={get(
                          "day",
                          !item && calendarDay !== null ? calendarDay : "",
                        )}
                        required
                      />
                    </label>
                    <label>
                      成立年份
                      <NumberInput
                        name="eventYear"
                        min={1900}
                        max={9999}
                        defaultValue={get("eventYear")}
                      />
                    </label>
                  </div>
                  <label>
                    说明
                    <Textarea
                      name="description"
                      defaultValue={get("description")}
                    />
                  </label>
                  <label>
                    展示开始日期
                    <Input
                      name="displayFrom"
                      type="date"
                      defaultValue={get("displayFrom")}
                    />
                  </label>
                  <label>
                    展示结束日期
                    <Input
                      name="displayUntil"
                      type="date"
                      defaultValue={get("displayUntil")}
                    />
                  </label>
                  <label className="editorial-check">
                    <Checkbox
                      name="enabled"
                      defaultChecked={!!fields?.enabled}
                    />{" "}
                    启用首页横幅
                  </label>
                  <AssociationPicker
                    name="relatedTopicIds"
                    label="关联专题"
                    initial={ids(fields?.relatedTopicIds)}
                    choices={(topicRows ?? [])
                      .filter(
                        (row) =>
                          row.status === "published" &&
                          row.access_level <=
                            effectiveContentAccessLevel(identity),
                      )
                      .map(({ id, title }) => ({ id, label: title }))}
                    changed={dirty}
                  />
                </>
              ) : mode === "committee" ? (
                item && get("status") !== "draft" ? (
                  <>
                    <RevisionPolicyFields
                      leader={isGovernanceLeader(identity.role)}
                      onUrgentChange={setCommitteeUrgent}
                    />
                    {get("status") === "published" && (
                      <label>
                        拟变更发布状态
                        <Select name="status" defaultValue="published">
                          <option value="published">保持发布</option>
                          <option value="withdrawn">申请撤回</option>
                        </Select>
                      </label>
                    )}
                  </>
                ) : (
                  <p>当前内容为未发布状态，保存后可通过审定程序申请发布。</p>
                )
              ) : (
                <label>
                  发布状态
                  <Select name="status" defaultValue={get("status", "draft")}>
                    <option value="draft">草稿</option>
                    <option value="published">发布</option>
                    <option value="withdrawn">撤回</option>
                  </Select>
                </label>
              )}
              <label>
                访问等级
                <Select name="accessLevel" defaultValue={get("accessLevel", 0)}>
                  {levelOptions(maxLevel)}
                </Select>
              </label>
              <AssociationPicker
                name={mode === "topics" ? "recordIds" : "relatedRecordIds"}
                label="关联史事"
                ordered={mode === "topics"}
                choices={recordOptions}
                changed={dirty}
                initial={ids(
                  fields?.[
                    mode === "topics" ? "recordIds" : "relatedRecordIds"
                  ],
                )}
              />
            </SafeForm>
          )}
        </section>
      )}
    </>
  );
}

const historySnapshot = z.object({
  title: z.string().optional(),
  body: z.string().optional(),
});
function Revisions({ id }: { id: number }) {
  const revisions = useEditorQuery(
    ["biography-history", id],
    `/api/biographies/${id}/revisions`,
    biographyHistory,
  );
  const [comparison, setComparison] = useState<[number, number] | null>(null);
  const comparisonButton = useRef<HTMLButtonElement>(null);
  const list = queryData(revisions);
  if (!list) return <EditorQueryState query={revisions} label="列传修订历史" />;
  // The API returns the actual approved historical snapshots. Do not invent a
  // missing version or render invalid snapshot text as archive content.
  const valid = list.flatMap((row) => {
    try {
      const draft = historySnapshot.safeParse(
        JSON.parse(row.snapshot) as unknown,
      );
      if (
        draft.success &&
        (draft.data.title !== undefined || draft.data.body !== undefined)
      )
        return [{ row, draft: draft.data }];
    } catch {
      // Preserve the historical record in the service; only omit its unavailable preview.
    }
    return [];
  });
  const left = comparison && valid.find(({ row }) => row.id === comparison[0]);
  const right = comparison && valid.find(({ row }) => row.id === comparison[1]);
  const label = ({ row }: (typeof valid)[number]) =>
    `#${row.id} · ${row.created_at || "时间未录"} · ${row.editor_name || (row.editor_kind === "committee" ? "委员会" : "本人")}`;
  return (
    <section className="editorial-panel" aria-label="列传修订历史">
      <div className="editorial-actions">
        <h3>列传修订历史</h3>
        {valid.length >= 2 && (
          <Button
            type="button"
            variant="outline"
            ref={comparisonButton}
            aria-expanded={!!left && !!right}
            onClick={() => setComparison([valid[0]!.row.id, valid[1]!.row.id])}
          >
            对照修订
          </Button>
        )}
      </div>
      {valid.length < list.length && (
        <p role="status">存在无法读取的修订快照。</p>
      )}
      {left && right && comparison && (
        <section className="editorial-panel" aria-label="列传修订对照">
          <Button
            type="button"
            variant="outline"
            onClick={() => {
              setComparison(null);
              comparisonButton.current?.focus();
            }}
          >
            关闭对照
          </Button>
          <div className="record-version-comparison">
            {([left, right] as const).map((item, index) => (
              <article key={index} className="record-editor__paper">
                <label>
                  {index === 0 ? "对照快照一" : "对照快照二"}
                  <Select
                    value={String(item.row.id)}
                    onChange={(event) =>
                      setComparison(
                        index === 0
                          ? [Number(event.currentTarget.value), comparison[1]]
                          : [comparison[0], Number(event.currentTarget.value)],
                      )
                    }
                  >
                    {valid
                      .filter(({ row }) => row.id !== comparison[1 - index])
                      .map((entry) => (
                        <option key={entry.row.id} value={entry.row.id}>
                          {label(entry)}
                        </option>
                      ))}
                  </Select>
                </label>
                <h4>{item.draft.title || "标题未录"}</h4>
                {item.draft.body !== undefined ? (
                  <RecordText value={item.draft.body} />
                ) : (
                  <p>快照未记录正文。</p>
                )}
              </article>
            ))}
          </div>
        </section>
      )}
      {valid.length ? (
        <ul className="editorial-list">
          {valid.map((item) => (
            <li className="editorial-card" key={item.row.id}>
              <details>
                <summary>
                  {label(item)} · {item.draft.title || "标题未录"}
                </summary>
                {item.draft.body !== undefined ? (
                  <RecordText value={item.draft.body} />
                ) : (
                  <p>快照未记录正文。</p>
                )}
              </details>
            </li>
          ))}
        </ul>
      ) : (
        <p>暂无可读取的修订记录。</p>
      )}
    </section>
  );
}

export function BiographyWorkspace({
  own,
  dirty,
  saved,
  discard,
}: {
  own: boolean;
  dirty: () => void;
  saved: () => void;
  discard: (keepDirty?: boolean) => boolean;
}) {
  const { identity, write } = useEditor();
  const ownedQuery = useEditorQuery(
    ["my-biography"],
    "/api/biographies/me",
    biography.nullable(),
    own || identity.rosterVerified,
  );
  const listQuery = useEditorQuery(
    ["biographies"],
    "/api/biographies",
    z.array(biography),
    !own,
  );
  const recordsQuery = useEditorQuery(
    ["biography-record-picker"],
    own ? "/api/records?status=approved" : "/api/records",
    sourceChoices,
  );
  const [selected, setSelected] = useState<number | null>(null);
  const returnFocus = useRef<number | null>(null);
  useEffect(() => {
    if (selected !== null || returnFocus.current === null) return;
    document
      .querySelector<HTMLButtonElement>(
        `[data-record-trigger="${returnFocus.current}"]`,
      )
      ?.focus();
    returnFocus.current = null;
  }, [selected]);
  const [searchText, setSearchText] = useState("");
  const [expanded, setExpanded] = useState<number | null>(null);
  const editPanel = useEditPanelFocus<HTMLHeadingElement>();
  const [history, setHistory] = useState<number | null>(null);
  const [formKey, setFormKey] = useState(0);
  const [operation, setOperation] = useState(false);
  const [notice, setNotice] = useState("");
  const owned = queryData(ownedQuery);
  const list = queryData(listQuery);
  const records = queryData(recordsQuery);
  if (
    own
      ? owned === undefined
      : !list || (identity.rosterVerified && owned === undefined)
  ) {
    return own || (identity.rosterVerified && owned === undefined) ? (
      <EditorQueryState query={ownedQuery} label="本人列传" />
    ) : (
      <EditorQueryState query={listQuery} label="列传" />
    );
  }
  if (!records)
    return <EditorQueryState query={recordsQuery} label="关联史事" />;
  const item = own ? owned : list?.find((row) => row.id === selected);
  const ownGuard = own || (item && owned?.id === item.id);
  const recordOptions = records
    .filter(
      (row) =>
        row.access_level <= effectiveContentAccessLevel(identity) &&
        (!own || row.status === "approved"),
    )
    .map(({ id, title }) => ({ id, label: title }));

  return (
    <>
      {(own || (selected === null && history === null)) && (
        <section className="editorial-panel">
          <header className="admin-workspace-heading">
            <h2>{own ? "本人列传" : "列传管理"}</h2>
            <p>
              {own
                ? "首次创建后发布。本人修改保留现有发布状态，修订历史可查。"
                : "选择已有列传进行编纂；人物归属由名册核验。"}
            </p>
          </header>
          {!own && (
            <>
              <SearchToolbar
                title="列传"
                fields={{ search: { label: "搜索列传", value: searchText } }}
                count={
                  (list ?? []).filter(
                    (row) =>
                      row.access_level <=
                        effectiveContentAccessLevel(identity) &&
                      [row.title, row.person_name, row.body].some((v) =>
                        String(v ?? "")
                          .toLocaleLowerCase()
                          .includes(searchText.trim().toLocaleLowerCase()),
                      ),
                  ).length
                }
                onApply={(next) => {
                  setSearchText(next.search);
                  setExpanded(null);
                }}
              />
              <ul className="editorial-list">
                {(list ?? [])
                  .filter(
                    (row) =>
                      row.access_level <=
                        effectiveContentAccessLevel(identity) &&
                      [row.title, row.person_name, row.body].some((value) =>
                        String(value ?? "")
                          .toLocaleLowerCase()
                          .includes(searchText.trim().toLocaleLowerCase()),
                      ),
                  )
                  .map((row) => (
                    <EditorialManagementCard
                      titleHeading
                      key={row.id}
                      id={row.id}
                      title={row.title}
                      meta={
                        <>
                          {row.person_name || "归属待核验"} · Lv.
                          {row.access_level} · {row.status}
                        </>
                      }
                      excerpt={row.body}
                      expanded={expanded === row.id}
                      controls={`biography-preview-${row.id}`}
                      onToggle={() =>
                        setExpanded(expanded === row.id ? null : row.id)
                      }
                      actions={
                        <>
                          <Button
                            type="button"
                            variant="outline"
                            onClick={() => {
                              if (discard()) {
                                setSelected(row.id);
                                editPanel.reveal();
                              }
                            }}
                          >
                            编辑
                          </Button>
                          <Button
                            type="button"
                            variant="outline"
                            onClick={() => {
                              if (discard()) {
                                setHistory(row.id);
                                setExpanded(null);
                              }
                            }}
                          >
                            查看修订历史
                          </Button>
                          {!!row.identity_issue &&
                            !row.person_name &&
                            roleAtLeast(identity.role, "SupervisorGeneral") && (
                              <Button
                                type="button"
                                variant="outline"
                                disabled={operation}
                                onClick={() => {
                                  if (
                                    !discard() ||
                                    !window.confirm(
                                      "已核对该列传的身份失效，需要解除旧人物关联？",
                                    )
                                  )
                                    return;
                                  setOperation(true);
                                  setNotice("");
                                  void write(
                                    `/api/biographies/${row.id}`,
                                    "PUT",
                                    { characterId: null },
                                    row.revision,
                                  )
                                    .then(
                                      () => setNotice("失效关联已解除。"),
                                      (error: unknown) =>
                                        setNotice(writeError(error)),
                                    )
                                    .finally(() => setOperation(false));
                                }}
                              >
                                解除失效关联
                              </Button>
                            )}
                        </>
                      }
                    >
                      {expanded === row.id && (
                        <section
                          className="editorial-panel"
                          id={`biography-preview-${row.id}`}
                          aria-label="条目预览"
                        >
                          <div className="editorial-actions">
                            <h3>{row.title}</h3>
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              onClick={() => setExpanded(null)}
                            >
                              关闭预览
                            </Button>
                          </div>
                          <article className="record-editor__paper">
                            <RecordText value={row.body ?? ""} />
                          </article>
                        </section>
                      )}
                    </EditorialManagementCard>
                  ))}
              </ul>
            </>
          )}
          {own && item && (
            <Button
              type="button"
              variant="outline"
              onClick={() => setHistory(item.id)}
            >
              查看修订历史
            </Button>
          )}
          {notice && <p role="status">{notice}</p>}
        </section>
      )}
      {(own || item) && (own || history === null) && (
        <section className="editorial-panel">
          <SafeForm
            key={`${item?.id ?? "own-new"}:${item?.revision ?? 0}:${formKey}`}
            reload={async () => {
              if (!discard(true)) return false;
              const result = await (own ? ownedQuery : listQuery).refetch();
              if (!result.isSuccess) return false;
              saved();
              setFormKey((next) => next + 1);
              return true;
            }}
            label={item ? "保存列传" : "发布列传"}
            renderToolbar={(actions) => (
              <EditorialComposerToolbar
                title={item ? "编辑列传" : "创建列传"}
                titleRef={editPanel.ref}
                {...actions}
              />
            )}
            cancel={
              !own
                ? () => {
                    if (discard()) {
                      returnFocus.current = selected;
                      setSelected(null);
                    }
                  }
                : undefined
            }
            dirty={dirty}
            after={saved}
            save={async (data) => {
              const title = formValue(data, "title").trim();
              const body = formValue(data, "body");
              if (!title || !body.trim())
                throw new EditorialInputError("请填写列传标题和正文。");
              const fields = {
                title,
                body,
                relatedRecordIds: formIds(data, "relatedRecordIds"),
              };
              const patch = ownGuard
                ? fields
                : {
                    ...fields,
                    accessLevel: Number(formValue(data, "accessLevel")),
                    status: formValue(data, "status"),
                  };
              if (item)
                await write(
                  `/api/biographies/${item.id}`,
                  "PUT",
                  patch,
                  item.revision,
                );
              else if (own) await write("/api/biographies/me", "POST", fields);
            }}
          >
            <label>
              列传标题
              <Input
                name="title"
                required
                maxLength={120}
                defaultValue={item?.title || "列传"}
              />
            </label>
            <SectionBody initial={item?.body ?? ""} required />
            {!ownGuard && item && (
              <>
                <label>
                  访问等级
                  <Select name="accessLevel" defaultValue={item.access_level}>
                    {levelOptions(
                      Math.min(5, effectiveContentAccessLevel(identity)),
                    )}
                  </Select>
                </label>
                <label>
                  发布状态
                  <Select name="status" defaultValue={item.status}>
                    <option value="published">发布</option>
                    <option value="hidden">隐藏</option>
                    <option value="withdrawn">撤回</option>
                  </Select>
                </label>
              </>
            )}
            <AssociationPicker
              name="relatedRecordIds"
              label="关联史事"
              choices={recordOptions}
              initial={ids(item?.related_record_ids)}
              changed={dirty}
            />
          </SafeForm>
        </section>
      )}
      {!own && selected !== null && !item && (
        <section className="editorial-panel">
          <p role="alert">该列传已不存在或不可访问，请重新选择。</p>
          <Button
            type="button"
            variant="outline"
            onClick={() => {
              if (discard()) setSelected(null);
            }}
          >
            返回列传管理
          </Button>
        </section>
      )}
      {!own && selected === null && history === null && !list?.length && (
        <EmptyState title="暂无列传" />
      )}
      {history !== null && (
        <section className="editorial-panel">
          <Button
            type="button"
            variant="outline"
            onClick={() => setHistory(null)}
          >
            返回列传管理
          </Button>
          <Revisions id={history} />
        </section>
      )}
    </>
  );
}
