import {
  RevisionPolicyFields,
  isGovernanceLeader,
  revisionRequest,
} from "./GovernanceRevisionFields";
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";
import { LEGACY_GRADES } from "@/app/legacy-routing";
import { recordManagementLevel } from "@/session/committee-roles";
import {
  EditorQueryState,
  personChoices,
  roleAtLeast,
  useEditor,
  useEditorQuery,
} from "./lifecycle";
import { AssociationPicker } from "./AssociationPicker";
import { formIds, ids } from "./association-utils";
import { FieldSelect } from "@/components/ui/select";
import { ArrowLeft, Redo2, Undo2 } from "lucide-react";
import { RecordText } from "@/features/records/RecordText";
import { EditorialComposer, EditorialComposerBody } from "./EditorialComposer";
import { Checkbox, Input, Select, Textarea } from "@/components/ui/controls";
import { Button } from "@/components/ui/button";
import { RecordRelationEditor } from "./RecordRelationEditor";
import { RecordEditorSkeleton } from "./RecordEditorSkeleton";
import {
  Levels,
  get,
  bool,
  typeNames,
  useSave,
  type RecordRow,
  type Version,
} from "./record-workspace-common";
import "./record-composer.css";
function formatChineseDate(value: string) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  return match ? `${match[1]}年${Number(match[2])}月${Number(match[3])}日` : "";
}

function parseChineseDate(value: string): string | null {
  const normalized = value.trim();
  if (!normalized) return "";
  const match = /^(\d{4})年(\d{1,2})月(\d{1,2})日$/.exec(normalized);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const parsed = new Date(0);
  parsed.setUTCFullYear(year, month - 1, day);
  if (
    !year ||
    parsed.getUTCFullYear() !== year ||
    parsed.getUTCMonth() !== month - 1 ||
    parsed.getUTCDate() !== day
  )
    return null;
  return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

function RecordForm({
  record,
  original,
  finish,
  relation,
  cancel,
}: {
  record?: RecordRow;
  original?: Version;
  finish: (message?: string) => Promise<unknown>;
  relation?: { editor: ReactNode; saveRelations: () => Promise<void> };
  cancel?: () => void;
}) {
  const {
    identity,
    write,
    clearDirty,
    markDirty,
    refreshQueries,
    confirmDiscard,
  } = useEditor();
  const [recordSaved, setRecordSaved] = useState(false);
  const [urgentRevision, setUrgentRevision] = useState(false);
  const savedRef = useRef(false);
  const resultMessage = useRef<string | undefined>(undefined);
  const save = useSave(async () => {
    await finish(resultMessage.current);
    clearDirty();
    refreshQueries();
  }, !!relation);
  const canSetLevel = roleAtLeast(identity.role, "SupervisorGeneral");
  const people = useEditorQuery(
    ["record-people"],
    "/api/characters",
    personChoices,
  );
  const rawPeople = record?.related_character_ids;
  const [manual, setManual] = useState(
    Array.isArray(rawPeople) ||
      (typeof rawPeople === "string" && rawPeople.trim().startsWith("[")),
  );
  const [title, setTitle] = useState(record?.title ?? "");
  const [grade, setGrade] = useState(record?.grade ?? "七下");
  const [commentary, setCommentary] = useState(original?.commentary ?? "");
  const [notes, setNotes] = useState(original?.notes ?? "");
  const [pane, setPane] = useState<"edit" | "preview">("edit");
  const bodyRef = useRef<HTMLTextAreaElement>(null);
  const [category, setCategory] = useState(record?.type ?? "zhengshi");
  const [body, setBody] = useState(original?.body ?? "");
  const [pastBodies, setPastBodies] = useState<string[]>([]);
  const [futureBodies, setFutureBodies] = useState<string[]>([]);
  const date = record?.date?.slice(0, 10) ?? "";
  const [dateLabel, setDateLabel] = useState(() => formatChineseDate(date));
  const formRef = useRef<HTMLFormElement>(null);
  const parsedDate = parseChineseDate(dateLabel);

  useLayoutEffect(() => {
    function resizeBody() {
      const field = bodyRef.current;
      if (!field || !field.offsetWidth) return;
      field.style.height = "auto";
      field.style.height = `${field.scrollHeight + field.offsetHeight - field.clientHeight}px`;
    }
    resizeBody();
    window.addEventListener("resize", resizeBody);
    return () => window.removeEventListener("resize", resizeBody);
  }, [body, pane]);
  useEffect(() => {
    const dialog = formRef.current?.closest("dialog");
    const viewport = window.visualViewport;
    if (!dialog || !viewport) return;
    const updateViewport = () => {
      dialog.style.setProperty(
        "--editor-visual-height",
        `${viewport.height}px`,
      );
      dialog.style.setProperty(
        "--editor-visual-top",
        `${viewport.offsetTop}px`,
      );
    };
    updateViewport();
    viewport.addEventListener("resize", updateViewport);
    return () => {
      viewport.removeEventListener("resize", updateViewport);
      dialog.style.removeProperty("--editor-visual-height");
      dialog.style.removeProperty("--editor-visual-top");
    };
  }, []);
  function changeBody(next: string) {
    if (next === body) return;
    setPastBodies((past) => [...past.slice(-49), body]);
    setFutureBodies([]);
    setBody(next);
    bodyRef.current?.setCustomValidity("");
    markDirty();
  }
  function undoBody() {
    const previous = pastBodies.at(-1);
    if (previous === undefined) return;
    setFutureBodies((future) => [...future, body]);
    setPastBodies((past) => past.slice(0, -1));
    setBody(previous);
    markDirty();
  }
  function redoBody() {
    const next = futureBodies.at(-1);
    if (next === undefined) return;
    setPastBodies((past) => [...past, body]);
    setFutureBodies((future) => future.slice(0, -1));
    setBody(next);
    markDirty();
  }
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    if (parsedDate === null) {
      const field =
        event.currentTarget.querySelector<HTMLInputElement>("[name=date]");
      field?.setCustomValidity("请输入有效日期，格式为 YYYY年M月D日。");
      field?.reportValidity();
      return;
    }
    const payload = {
      title: get(data, "title").trim(),
      grade: get(data, "grade"),
      type: category,
      date: parsedDate,
      content: get(data, "body"),
      notes: get(data, "notes"),
      honorific: get(data, "commentary"),
      ...(canSetLevel ? { accessLevel: Number(get(data, "level")) } : {}),
      ...(record
        ? {
            related_character_ids: manual
              ? formIds(data, "RelatedCharacterIds")
              : null,
          }
        : {}),
      ...(!record && bool(data, "submitReview")
        ? { status: "pending_review" }
        : {}),
    };
    if (!savedRef.current && (!payload.title || !payload.content.trim()))
      return;
    void save.run(async () => {
      if (!savedRef.current) {
        if (record?.status === "approved") {
          const request = revisionRequest(
            data,
            payload,
            isGovernanceLeader(identity.role),
            record.access_level,
          );
          await write(
            `/api/records/${record.id}${request.urgent ? "" : "/governance"}`,
            request.urgent ? "PUT" : "POST",
            request.body,
            record.revision,
            true,
          );
          resultMessage.current = request.urgent
            ? "先行修订已确认执行；仍须登记独立后续审议。"
            : "修订申请已提交，尚未改变原文。打开史事详情查看审定进度。";
        } else
          await write(
            record ? `/api/records/${record.id}` : "/api/records",
            record ? "PUT" : "POST",
            payload,
            record?.revision,
            true,
          );
        if (relation) {
          savedRef.current = true;
          setRecordSaved(true);
          markDirty();
        }
      }
      if (relation) await relation.saveRelations();
    });
  }
  return (
    <EditorialComposer
      title={record ? "编辑稿件" : "新建稿件"}
      formRef={formRef}
      onSubmit={submit}
      onInvalidCapture={(event) => {
        if (event.target === bodyRef.current && pane === "preview") {
          event.preventDefault();
          setPane("edit");
          requestAnimationFrame(() => bodyRef.current?.reportValidity());
        }
      }}
      returnAction={
        cancel && (
          <Button
            type="button"
            variant="outline"
            disabled={save.busy}
            aria-label={record ? "退出编辑" : "返回稿件列表"}
            onClick={() => {
              if (confirmDiscard()) cancel();
            }}
          >
            <ArrowLeft size={16} aria-hidden="true" /> 返回
          </Button>
        )
      }
      submitAction={
        <Button
          variant="default"
          type="submit"
          disabled={
            save.blocked || (manual && (!people.isSuccess || people.isFetching))
          }
        >
          {recordSaved
            ? "继续保存关联"
            : record?.status === "approved"
              ? urgentRevision
                ? "确认先行修订"
                : "提交修订申请"
              : record
                ? "保存史事原文"
                : "创建稿件"}
        </Button>
      }
      status={
        <>
          {save.note}
          {recordSaved && !save.busy && (
            <p role="status">史事原文已保存。请确认关联操作结果后继续保存。</p>
          )}
        </>
      }
      disabled={save.blocked || recordSaved}
    >
      {record?.status === "pending_review" && record.publication_review && (
        <p role="note">
          修改待正式收录稿件将使原审定意见失效，须重新审核后方可正式收录。
        </p>
      )}
      <section className="record-editor__section record-editor__basics">
        <h3>基本信息</h3>
        <label className="record-editor__title-field">
          标题
          <Input
            name="title"
            required
            value={title}
            onChange={(event) => {
              setTitle(event.currentTarget.value);
              markDirty();
            }}
          />
        </label>
        <label>
          学期
          <Select
            name="grade"
            value={grade}
            onChange={(event) => {
              setGrade(event.currentTarget.value);
              markDirty();
            }}
          >
            {LEGACY_GRADES.map((grade) => (
              <option key={grade}>{grade}</option>
            ))}
          </Select>
        </label>
        <div className="ui-form-field">
          <span>史事栏目</span>
          <FieldSelect
            label="史事栏目"
            value={category}
            onChange={(value) => {
              setCategory(value as RecordRow["type"]);
              markDirty();
            }}
            options={Object.entries(typeNames)}
          />
        </div>
        <label>
          日期
          <Input
            name="date"
            type="text"
            inputMode="numeric"
            autoComplete="off"
            placeholder="2026年5月3日"
            value={dateLabel}
            onChange={(event) => {
              event.currentTarget.setCustomValidity("");
              setDateLabel(event.currentTarget.value);
              markDirty();
            }}
          />
        </label>
      </section>
      <EditorialComposerBody
        pane={pane}
        onPaneChange={setPane}
        tools={
          <div className="editorial-record-tools">
            <span>{Array.from(body).length.toLocaleString("zh-CN")} 字</span>

            <Button
              variant="outline"
              size="sm"
              type="button"
              disabled={!pastBodies.length || save.blocked || recordSaved}
              onClick={undoBody}
              aria-label="撤销正文修改"
            >
              <Undo2 size={16} aria-hidden="true" />
              撤销
            </Button>
            <Button
              variant="outline"
              size="sm"
              type="button"
              disabled={!futureBodies.length || save.blocked || recordSaved}
              onClick={redoBody}
              aria-label="重做正文修改"
            >
              <Redo2 size={16} aria-hidden="true" />
              重做
            </Button>
          </div>
        }
        preview={
          <article className="record-editor__paper">
            <header>
              <h4>{title.trim() || "未命名稿件"}</h4>
              <p>
                {grade} · {typeNames[category]}
                {dateLabel ? ` · ${dateLabel}` : ""}
              </p>
            </header>
            {body ? (
              <RecordText value={body} />
            ) : (
              <p className="editorial-record-preview__empty">
                正文内容将在这里显示。
              </p>
            )}
            {commentary && (
              <div className="record-editor__commentary">
                <RecordText value={commentary} />
              </div>
            )}
            {notes && (
              <div className="record-editor__notes">
                <RecordText value={notes} />
              </div>
            )}
          </article>
        }
      >
        <label>
          原文正文
          <Textarea
            ref={bodyRef}
            className="record-editor__body-input"
            name="body"
            required
            value={body}
            onChange={(event) => changeBody(event.currentTarget.value)}
          />
        </label>
      </EditorialComposerBody>
      <section className="record-editor__section record-editor__supplement">
        <h3>史评与史料</h3>
        <label>
          史评及史称
          <Textarea
            name="commentary"
            value={commentary}
            onChange={(event) => {
              setCommentary(event.currentTarget.value);
              markDirty();
            }}
          />
        </label>
        <label>
          注释及史料来源
          <Textarea
            name="notes"
            value={notes}
            onChange={(event) => {
              setNotes(event.currentTarget.value);
              markDirty();
            }}
          />
        </label>
      </section>
      <section className="record-editor__section record-editor__support">
        <h3>管理与关联</h3>
        {canSetLevel && (
          <Levels
            max={recordManagementLevel(identity)}
            value={record?.access_level ?? 0}
          />
        )}
        {record && (
          <section className="editorial-form__section">
            <h3>关联人物</h3>
            <div className="ui-form-field">
              <span>人物关联方式</span>
              <FieldSelect
                label="人物关联方式"
                value={manual ? "manual" : "auto"}
                onChange={(value) => {
                  setManual(value === "manual");
                  markDirty();
                }}
                options={[
                  ["auto", "按姓名和别名自动识别"],
                  ["manual", "手动指定人物"],
                ]}
              />
            </div>
            {manual &&
              (people.isSuccess && !people.isFetching ? (
                <AssociationPicker
                  name="RelatedCharacterIds"
                  label="相关人物"
                  initial={ids(rawPeople)}
                  choices={people.data.map((person) => ({
                    id: person.id,
                    label: person.name,
                  }))}
                />
              ) : (
                <EditorQueryState query={people} label="相关人物" />
              ))}
          </section>
        )}
        {!record && (
          <label>
            <Checkbox name="submitReview" />
            创建后直接提交审核
          </label>
        )}
        {record?.status === "approved" && (
          <RevisionPolicyFields
            leader={isGovernanceLeader(identity.role)}
            onUrgentChange={setUrgentRevision}
          />
        )}
        {relation?.editor}
      </section>
    </EditorialComposer>
  );
}
type ComposerProps = {
  finish: (message?: string) => Promise<unknown>;
  cancel: () => void;
} & ({ row: RecordRow; original: Version } | { row?: never; original?: never });
export default function RecordComposer({
  row,
  original,
  cancel,
  finish,
}: ComposerProps) {
  if (!row || !original) return <RecordForm cancel={cancel} finish={finish} />;
  if (row.status === "approved")
    return (
      <RecordForm
        record={row}
        original={original}
        cancel={cancel}
        finish={finish}
      />
    );
  return (
    <RecordRelationEditor recordId={row.id} loading={<RecordEditorSkeleton />}>
      {(relation) => (
        <RecordForm
          record={row}
          original={original}
          relation={relation}
          cancel={cancel}
          finish={finish}
        />
      )}
    </RecordRelationEditor>
  );
}
